import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Provider } from "react-redux";

import type { WalletEvent, WalletEventChanges } from "../../modules/payment-capture-test";
import { router } from "expo-router";

import { api } from "../api/endpoints";
import WalletReviewScreen from "../screens/WalletImportsScreen/WalletReviewScreen";
import { createStore } from "../store";
import { loadMe } from "../store/slices/authSlice";
import { fetchCategories } from "../store/slices/catalogSlices";
import { strings } from "../strings/he";
import { fulfilled, makeCategory, makeTransaction, meWithHousehold, respond } from "../test-utils/fixtures";

const ID = "wallet:BBBBBBBBBBBBBBBBBBBBBBBB";
const mockNative = {
  events: [] as WalletEvent[],
  settings: { enabled: true, categoryId: null as string | null, householdId: "h1", verifiedSourceCount: 1 },
  listeners: [] as (() => void)[],
};

jest.mock("../../modules/payment-capture-test", () => ({
  isPaymentCaptureTestAvailable: true,
  getStatus: () => ({ listenerAccessGranted: true }),
  getWalletImportSettings: () => ({ ...mockNative.settings }),
  getWalletEvents: () => mockNative.events.map((e) => ({ ...e })),
  updateWalletEvent: (importId: string, changes: WalletEventChanges) => {
    Object.assign(mockNative.events.find((e) => e.importId === importId)!, changes);
    mockNative.listeners.forEach((l) => l());
    return true;
  },
  cancelWalletReviewNotification: jest.fn(),
  addChangeListener: (listener: () => void) => {
    mockNative.listeners.push(listener);
    return { remove: () => (mockNative.listeners = mockNative.listeners.filter((l) => l !== listener)) };
  },
}));

jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  return {
    useFocusEffect: (run: () => void | (() => void)) => useEffect(run, [run]),
    useNavigation: () => ({ isFocused: () => true, getState: () => ({ routes: [{ name: "wallet-review/[importId]" }] }) }),
    router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() },
  };
});

jest.mock("../api/endpoints", () => ({
  api: { categories: { list: jest.fn(() => new Promise(() => undefined)) }, transactions: { create: jest.fn() } },
}));

const createApi = api.transactions.create as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockNative.listeners = [];
  mockNative.settings.categoryId = null;
  mockNative.events = [
    {
      importId: ID,
      sourcePackage: "com.google.android.apps.walletnfcrel",
      channelId: "payments",
      title: "סופר השכונה",
      text: "₪42.90",
      bigText: null,
      occurredAt: new Date(2026, 11, 8, 14, 5).getTime(),
      capturedAt: new Date(2026, 11, 8, 14, 5).getTime(),
      status: "pending",
      attempts: 0,
    },
  ];
});

async function renderReview() {
  const store = createStore();
  store.dispatch(fulfilled(loadMe, meWithHousehold, undefined));
  respond(store, fetchCategories, [makeCategory({ id: "food", name: "אוכל" }), makeCategory({ id: "fun", name: "בילויים" })], undefined);
  await render(
    <SafeAreaProvider initialMetrics={{ insets: { top: 0, left: 0, right: 0, bottom: 0 }, frame: { x: 0, y: 0, width: 400, height: 800 } }}>
      <Provider store={store}>
        <WalletReviewScreen importId={ID} />
      </Provider>
    </SafeAreaProvider>,
  );
  return store;
}

const approveButton = () => screen.getByTestId("wallet-approve");

describe("WalletReviewScreen", () => {
  it("shows merchant, amount and date, and needs a category before approving", async () => {
    await renderReview();
    expect(screen.getByText("סופר השכונה")).toBeTruthy();
    expect(screen.getByText(/42\.90/)).toBeTruthy();
    expect(screen.getByText("08/12/2026 14:05")).toBeTruthy();
    expect(screen.getByText(strings.WALLET_CHOOSE_CATEGORY)).toBeTruthy();
    expect(approveButton().props.accessibilityState).toMatchObject({ disabled: true });
  });

  it("creates one expense in the chosen category, even when Approve is tapped twice", async () => {
    mockNative.settings.categoryId = "food";
    const store = await renderReview();
    let respondToCreate!: (value: unknown) => void;
    createApi.mockReturnValue(new Promise((resolve) => (respondToCreate = resolve)));

    await fireEvent.press(screen.getByText("בילויים"));
    await fireEvent.press(approveButton());
    await fireEvent.press(approveButton()); // while the first request is in flight
    expect(store.getState().transactions.ids).toEqual([]);
    await act(async () => respondToCreate(makeTransaction({ id: "t1", categoryId: "fun" })));

    expect(createApi).toHaveBeenCalledTimes(1);
    expect(createApi).toHaveBeenCalledWith(expect.objectContaining({ categoryId: "fun", amountAgorot: 4290, importId: ID }));
    expect(store.getState().transactions.ids).toEqual(["t1"]);
    // Leaves the review: it is replaced by the pending list (no list underneath here).
    expect(router.replace).toHaveBeenCalledWith("/wallet-imports");
    expect(router.replace).toHaveBeenCalledTimes(1);
  });

  it("rejects only after confirmation, without creating an expense", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await renderReview();

    await fireEvent.press(screen.getByTestId("wallet-reject"));
    expect(mockNative.events[0]!.status).toBe("pending");
    const buttons = alert.mock.calls[0]![2]!;
    await act(async () => buttons.find((b) => b.style === "destructive")!.onPress!());

    expect(mockNative.events[0]!.status).toBe("rejected");
    expect(createApi).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith("/wallet-imports");
    alert.mockRestore();
  });

  it("offers only rejection when the notification could not be read with certainty", async () => {
    mockNative.events[0]!.text = "Refund ₪42.90";
    await renderReview();
    expect(screen.queryByTestId("wallet-approve")).toBeNull();
    expect(screen.getByTestId("wallet-review-raw")).toBeTruthy();
    expect(screen.getByTestId("wallet-reject")).toBeTruthy();
  });

  it("stays on the review, still pending, when approval fails", async () => {
    mockNative.settings.categoryId = "food";
    await renderReview();
    createApi.mockRejectedValueOnce(new Error("Network request failed"));

    await fireEvent.press(approveButton());

    expect(mockNative.events[0]!.status).toBe("pending");
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.back).not.toHaveBeenCalled();
    expect(screen.getByTestId("wallet-approve")).toBeTruthy();
  });
});
