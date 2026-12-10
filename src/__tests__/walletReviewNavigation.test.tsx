import { act, fireEvent } from "@testing-library/react-native";
import { router, Stack, usePathname } from "expo-router";
import { renderRouter, screen } from "expo-router/testing-library";
import { Alert, Text } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Provider } from "react-redux";

import type { WalletEvent, WalletEventChanges } from "../../modules/payment-capture-test";
import WalletReviewRoute from "../app/wallet-review/[importId]";
import { createStore } from "../store";
import { loadMe } from "../store/slices/authSlice";
import { fetchCategories } from "../store/slices/catalogSlices";
import { strings } from "../strings/he";
import { fulfilled, makeCategory, meWithHousehold, respond } from "../test-utils/fixtures";

/**
 * Regression: after rejecting a payment opened from its notification on a cold start, the review
 * screen stayed open, Back left the app, and reopening showed the same screen again.
 */

const ID = "test:A3mklJ99DxyzABCDEFGHIJ";
const mockNative = { events: [] as WalletEvent[] };

jest.mock("../../modules/payment-capture-test", () => ({
  isPaymentCaptureTestAvailable: true,
  getStatus: () => ({ listenerAccessGranted: true }),
  getWalletImportSettings: () => ({ enabled: false, categoryId: null, householdId: "h1", verifiedSourceCount: 0 }),
  getWalletEvents: () => mockNative.events.map((e) => ({ ...e })),
  updateWalletEvent: (importId: string, changes: WalletEventChanges) => {
    Object.assign(mockNative.events.find((e) => e.importId === importId)!, changes);
    return true;
  },
  cancelWalletReviewNotification: jest.fn(),
  addChangeListener: () => ({ remove: () => undefined }),
}));

jest.mock("../api/endpoints", () => ({
  api: { categories: { list: jest.fn(() => new Promise(() => undefined)) }, transactions: { create: jest.fn() } },
}));

function pendingTestPayment(): WalletEvent {
  return {
    importId: ID,
    sourcePackage: "com.tamarlaufer.spendo.dev",
    channelId: "spendo-payment-capture-test",
    title: "TEST בית קפה ד",
    text: "תשלום מדומה (TEST) ₪73.80",
    bigText: null,
    occurredAt: new Date(2026, 11, 9, 11, 0).getTime(),
    capturedAt: new Date(2026, 11, 9, 11, 0).getTime(),
    status: "pending",
    attempts: 0,
  };
}

const metrics = { insets: { top: 0, left: 0, right: 0, bottom: 0 }, frame: { x: 0, y: 0, width: 400, height: 800 } };

/** The app's stack as the root layout sets it up: the dashboard is the anchor under links. */
async function openFromNotification() {
  const store = createStore();
  store.dispatch(fulfilled(loadMe, meWithHousehold, undefined));
  respond(store, fetchCategories, [makeCategory({ id: "food", name: "אוכל" })], undefined);
  const Layout = () => (
    <SafeAreaProvider initialMetrics={metrics}>
      <Provider store={store}>
        <Stack />
        <Text testID="pathname">{usePathname()}</Text>
      </Provider>
    </SafeAreaProvider>
  );
  await renderRouter(
    {
      _layout: { default: Layout, unstable_settings: { anchor: "(tabs)" } },
      "(tabs)/_layout": () => <Stack screenOptions={{ headerShown: false }} />,
      "(tabs)/index": () => <Text>DASHBOARD</Text>,
      "wallet-imports": () => <Text>PENDING LIST</Text>,
      "wallet-review/[importId]": WalletReviewRoute,
    },
    // Cold start: the notification's link is the only entry; there is no earlier screen.
    { initialUrl: `/wallet-review/${encodeURIComponent(ID)}` },
  );
}

const pathname = () => screen.getByTestId("pathname").props.children as string;

async function rejectOnScreen() {
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  await fireEvent.press(screen.getByTestId("wallet-reject"));
  const buttons = alert.mock.calls[0]![2]!;
  await act(async () => buttons.find((b) => b.style === "destructive")!.onPress!());
  alert.mockRestore();
}

beforeEach(() => {
  mockNative.events = [pendingTestPayment()];
});

describe("leaving a payment review opened from its notification", () => {
  it("has the dashboard underneath on a cold start, so Back stays in the app", async () => {
    await openFromNotification();
    expect(screen.getByTestId("wallet-review")).toBeTruthy();
    expect(router.canGoBack()).toBe(true);

    await act(async () => router.back());
    expect(screen.getByText("DASHBOARD")).toBeTruthy();
  });

  it("replaces the review with the pending list after rejecting; Back then reaches the dashboard", async () => {
    await openFromNotification();
    await rejectOnScreen();

    expect(mockNative.events[0]!.status).toBe("rejected");
    expect(pathname()).toBe("/wallet-imports");
    expect(screen.getByText("PENDING LIST")).toBeTruthy();
    expect(screen.queryByTestId("wallet-review")).toBeNull();

    await act(async () => router.back());
    expect(pathname()).toBe("/");
    expect(screen.getByText("DASHBOARD")).toBeTruthy();
    expect(screen.queryByTestId("wallet-review")).toBeNull();
  });

  it("shows an already decided payment as handled, with no approval opportunity", async () => {
    mockNative.events[0]!.status = "rejected";
    await openFromNotification();

    expect(screen.getByText(strings.WALLET_REJECTED)).toBeTruthy();
    expect(screen.queryByTestId("wallet-approve")).toBeNull();
    expect(screen.queryByTestId("wallet-reject")).toBeNull();
    await fireEvent.press(screen.getByTestId("wallet-review-to-list"));
    expect(pathname()).toBe("/wallet-imports");
  });
});
