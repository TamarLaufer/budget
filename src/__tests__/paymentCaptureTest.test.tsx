import { act, fireEvent, render, screen } from "@testing-library/react-native";
import * as Notifications from "expo-notifications";
import { AppState, type AppStateStatus } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import * as captureModule from "../../modules/payment-capture-test";
import PaymentCaptureTestScreen from "../screens/PaymentCaptureTestScreen/PaymentCaptureTestScreen";
import { strings } from "../strings/he";

/** Native state the mocked module reports; tests change it to play the system and the listener. */
const mockNative = {
  available: true,
  status: {
    listenerAccessGranted: false,
    listenerConnected: false,
    notificationsEnabled: false,
    testChannelEnabled: true,
    maxEvents: 20,
  },
  events: [] as captureModule.CapturedTestEvent[],
  walletEvents: [] as Partial<captureModule.WalletEvent>[],
  changeListeners: [] as (() => void)[],
};

jest.mock("../../modules/payment-capture-test", () => ({
  get isPaymentCaptureTestAvailable() {
    return mockNative.available;
  },
  getStatus: jest.fn(() => ({ ...mockNative.status })),
  getEvents: jest.fn(() => [...mockNative.events]),
  clearEvents: jest.fn(),
  generateTestPayment: jest.fn(() => "event-id"),
  openListenerSettings: jest.fn(),
  openNotificationSettings: jest.fn(),
  requestRebind: jest.fn(),
  postTestImportPayment: jest.fn(() => "test:import-id"),
  getWalletEvents: jest.fn(() => mockNative.walletEvents),
  addChangeListener: jest.fn((listener: () => void) => {
    mockNative.changeListeners.push(listener);
    return { remove: () => (mockNative.changeListeners = mockNative.changeListeners.filter((l) => l !== listener)) };
  }),
}));
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: jest.fn(() => Promise.resolve({ granted: false, canAskAgain: true })),
  requestPermissionsAsync: jest.fn(() => Promise.resolve({ granted: true, canAskAgain: true })),
}));

const metrics = { insets: { top: 0, left: 0, right: 0, bottom: 0 }, frame: { x: 0, y: 0, width: 400, height: 800 } };
const renderScreen = () =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <PaymentCaptureTestScreen />
    </SafeAreaProvider>,
  );

const native = captureModule as jest.Mocked<typeof captureModule>;
const notifications = Notifications as jest.Mocked<typeof Notifications>;

const syntheticEvent: captureModule.CapturedTestEvent = {
  id: "0f8fad5b-d9cb-469f-a165-70867728950e",
  merchant: "בית עסק לבדיקה",
  amountAgorot: 4290,
  currency: "ILS",
  postedAt: 1_765_000_000_000,
  capturedAt: 1_765_000_000_050,
};

/** The native listener captured something (or its connection changed) and tells JS. */
const listenerReportsChange = () => act(async () => mockNative.changeListeners.forEach((listener) => listener()));

let appStateListeners: ((state: AppStateStatus) => void)[] = [];
const returnToApp = () => act(async () => appStateListeners.forEach((listener) => listener("active")));

beforeEach(() => {
  jest.clearAllMocks();
  mockNative.available = true;
  Object.assign(mockNative.status, {
    listenerAccessGranted: false,
    listenerConnected: false,
    notificationsEnabled: false,
    testChannelEnabled: true,
  });
  mockNative.events = [];
  mockNative.changeListeners = [];
  appStateListeners = [];
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
    appStateListeners.push(listener);
    return { remove: () => (appStateListeners = appStateListeners.filter((l) => l !== listener)) };
  });
});

describe("PaymentCaptureTestScreen", () => {
  it("is unavailable when the native module is not linked (production builds)", async () => {
    mockNative.available = false;
    await renderScreen();
    expect(screen.getByText(strings.PAYMENT_CAPTURE_UNAVAILABLE)).toBeTruthy();
    expect(screen.queryByText(strings.PAYMENT_CAPTURE_GENERATE)).toBeNull();
    expect(native.getStatus).not.toHaveBeenCalled();
  });

  it("shows display permission and listener access separately, both denied", async () => {
    await renderScreen();
    expect(screen.getByText(strings.PAYMENT_CAPTURE_DISPLAY_PERMISSION)).toBeTruthy();
    expect(screen.getByText(strings.PAYMENT_CAPTURE_LISTENER_ACCESS)).toBeTruthy();
    expect(screen.getAllByText(strings.PAYMENT_CAPTURE_DENIED)).toHaveLength(2);
    expect(screen.getByText(strings.PAYMENT_CAPTURE_NOT_CAPTURING)).toBeTruthy();
    // Connection is only meaningful once access is granted.
    expect(screen.queryByText(strings.PAYMENT_CAPTURE_LISTENER_CONNECTION)).toBeNull();
  });

  it("asks for display permission while Android still shows the prompt, otherwise opens settings", async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId("payment-capture-allow-display"));
    expect(notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(native.openNotificationSettings).not.toHaveBeenCalled();

    notifications.getPermissionsAsync.mockResolvedValueOnce({ granted: false, canAskAgain: false } as never);
    await fireEvent.press(screen.getByTestId("payment-capture-allow-display"));
    expect(native.openNotificationSettings).toHaveBeenCalledTimes(1);
  });

  it("opens listener settings, and picks up access granted there on return", async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId("payment-capture-open-listener-settings"));
    expect(native.openListenerSettings).toHaveBeenCalledTimes(1);

    Object.assign(mockNative.status, { listenerAccessGranted: true, listenerConnected: true, notificationsEnabled: true });
    await returnToApp();
    expect(screen.getAllByText(strings.PAYMENT_CAPTURE_GRANTED)).toHaveLength(2);
    expect(screen.getByText(strings.PAYMENT_CAPTURE_CONNECTED)).toBeTruthy();
    expect(screen.queryByText(strings.PAYMENT_CAPTURE_NOT_CAPTURING)).toBeNull();
  });

  it("offers a rebind when access is granted but the listener is not connected", async () => {
    Object.assign(mockNative.status, { listenerAccessGranted: true, listenerConnected: false, notificationsEnabled: true });
    await renderScreen();
    expect(screen.getByText(strings.PAYMENT_CAPTURE_DISCONNECTED)).toBeTruthy();
    await fireEvent.press(screen.getByText(strings.PAYMENT_CAPTURE_REBIND));
    expect(native.requestRebind).toHaveBeenCalledTimes(1);
  });

  it("only publishes a notification; the event appears once the listener captures it", async () => {
    Object.assign(mockNative.status, { listenerAccessGranted: true, listenerConnected: true, notificationsEnabled: true });
    await renderScreen();

    await fireEvent.press(screen.getByTestId("payment-capture-generate"));
    expect(native.generateTestPayment).toHaveBeenCalledWith(0);
    expect(screen.getByText(strings.PAYMENT_CAPTURE_POSTED)).toBeTruthy();
    expect(screen.queryAllByTestId("payment-capture-event")).toHaveLength(0);

    mockNative.events = [syntheticEvent];
    await listenerReportsChange();
    expect(screen.getAllByTestId("payment-capture-event")).toHaveLength(1);
    expect(screen.getByText("בית עסק לבדיקה")).toBeTruthy();
    expect(screen.getByText("42.90 ₪")).toBeTruthy();
  });

  it("schedules a delayed notification for the background test", async () => {
    Object.assign(mockNative.status, { listenerAccessGranted: true, listenerConnected: true, notificationsEnabled: true });
    await renderScreen();
    await fireEvent.press(screen.getByTestId("payment-capture-generate-delayed"));
    expect(native.generateTestPayment).toHaveBeenCalledWith(10);
    expect(screen.getByText(strings.PAYMENT_CAPTURE_SCHEDULED)).toBeTruthy();
  });

  it("cannot generate while notifications cannot be displayed", async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId("payment-capture-generate"));
    expect(native.generateTestPayment).not.toHaveBeenCalled();
  });

  it("explains native errors in Hebrew", async () => {
    Object.assign(mockNative.status, { notificationsEnabled: true });
    native.generateTestPayment.mockImplementationOnce(() => {
      throw Object.assign(new Error("Notifications are disabled for this app"), { code: "ERR_NOTIFICATIONS_DISABLED" });
    });
    await renderScreen();
    await fireEvent.press(screen.getByTestId("payment-capture-generate"));
    expect(screen.getByText(strings.PAYMENT_CAPTURE_ERRORS.ERR_NOTIFICATIONS_DISABLED!)).toBeTruthy();
  });

  it("clears the event history through native storage", async () => {
    Object.assign(mockNative.status, { listenerAccessGranted: true, listenerConnected: true, notificationsEnabled: true });
    mockNative.events = [syntheticEvent];
    native.clearEvents.mockImplementationOnce(() => {
      mockNative.events = [];
    });
    await renderScreen();
    expect(screen.getAllByTestId("payment-capture-event")).toHaveLength(1);

    await fireEvent.press(screen.getByTestId("payment-capture-clear"));
    expect(native.clearEvents).toHaveBeenCalledTimes(1);
    expect(screen.queryAllByTestId("payment-capture-event")).toHaveLength(0);
    expect(screen.getByText(strings.PAYMENT_CAPTURE_NO_EVENTS)).toBeTruthy();
  });

  it("posts each TEST fixture as a real notification for the review flow, and nothing else", async () => {
    Object.assign(mockNative.status, { listenerAccessGranted: true, listenerConnected: true, notificationsEnabled: true });
    await renderScreen();

    await fireEvent.press(screen.getByTestId("test-import-fixture-1"));
    await fireEvent.press(screen.getByTestId("test-import-fixture-1")); // a replay: same test id
    await fireEvent.press(screen.getByTestId("test-import-fixture-3"));

    expect(native.postTestImportPayment.mock.calls).toEqual([
      ["fixture-1", "TEST מרכול א", 3490],
      ["fixture-1", "TEST מרכול א", 3490],
      ["fixture-3", "TEST תחנת דלק ג", 6300],
    ]);
    expect(native.generateTestPayment).not.toHaveBeenCalled();
  });

  it("says which notification to tap after posting a new TEST payment", async () => {
    Object.assign(mockNative.status, { listenerAccessGranted: true, listenerConnected: true, notificationsEnabled: true });
    mockNative.walletEvents = [];
    await renderScreen();
    await fireEvent.press(screen.getByTestId("test-import-fixture-5"));
    expect(screen.getByText(/תשלום חדש ממתין לאישור/)).toBeTruthy();
  });

  it("says no approval notification follows when the TEST payment was already handled or is pending", async () => {
    Object.assign(mockNative.status, { listenerAccessGranted: true, listenerConnected: true, notificationsEnabled: true });
    mockNative.walletEvents = [{ importId: "test:import-id", status: "imported" }];
    await renderScreen();
    await fireEvent.press(screen.getByTestId("test-import-fixture-1"));
    expect(screen.getByText(/כבר טופל \(נרשם כהוצאה\)/)).toBeTruthy();

    mockNative.walletEvents = [{ importId: "test:import-id", status: "pending" }];
    await fireEvent.press(screen.getByTestId("test-import-fixture-1"));
    expect(screen.getByText(/כבר ממתין לאישור/)).toBeTruthy();
  });
});
