import type { WalletEvent, WalletEventChanges } from "../../modules/payment-capture-test";
import { api } from "../api/endpoints";
import { approveWalletCandidate, canApprove, rejectWalletCandidate } from "../paymentCapture/walletImport";
import { createStore } from "../store";
import { makeTransaction } from "../test-utils/fixtures";

const mockNative = { events: [] as WalletEvent[], cancelled: [] as string[] };

jest.mock("../../modules/payment-capture-test", () => ({
  isPaymentCaptureTestAvailable: true,
  getWalletEvents: () => mockNative.events.map((e) => ({ ...e })),
  updateWalletEvent: (importId: string, changes: WalletEventChanges) => {
    const event = mockNative.events.find((e) => e.importId === importId);
    if (!event) return false;
    Object.assign(event, changes);
    return true;
  },
  cancelWalletReviewNotification: (importId: string) => mockNative.cancelled.push(importId),
}));

jest.mock("../api/endpoints", () => ({ api: { transactions: { create: jest.fn() } } }));

const createApi = api.transactions.create as jest.Mock;
const ID = "wallet:AAAAAAAAAAAAAAAAAAAAAAAA";
const OCCURRED_AT = new Date(2026, 11, 8, 14, 5).getTime();

function candidate(overrides: Partial<WalletEvent> = {}): WalletEvent {
  return {
    importId: ID,
    sourcePackage: "com.google.android.apps.walletnfcrel",
    channelId: "payments",
    title: "סופר השכונה",
    text: "₪42.90",
    bigText: null,
    occurredAt: OCCURRED_AT,
    capturedAt: OCCURRED_AT + 1000,
    status: "pending",
    attempts: 0,
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const event = () => mockNative.events[0]!;
const storedTransactions = (store: ReturnType<typeof createStore>) => store.getState().transactions.ids;

beforeEach(() => {
  jest.resetAllMocks();
  mockNative.events = [candidate()];
  mockNative.cancelled = [];
});

describe("Wallet payment candidates", () => {
  it("are not expenses until approved", () => {
    const store = createStore();
    expect(createApi).not.toHaveBeenCalled();
    expect(storedTransactions(store)).toEqual([]);
    expect(canApprove(event())).toBe(true);
  });

  it("approval creates exactly one expense with the stable import id, then marks it imported", async () => {
    const store = createStore();
    createApi.mockResolvedValue(makeTransaction({ id: "t1", amountAgorot: 4290, categoryId: "food" }));

    await expect(approveWalletCandidate(store.dispatch, ID, "food")).resolves.toBe("t1");

    expect(createApi).toHaveBeenCalledTimes(1);
    expect(createApi).toHaveBeenCalledWith({
      type: "EXPENSE",
      amountAgorot: 4290,
      categoryId: "food",
      description: "סופר השכונה",
      transactionDate: "2026-12-08",
      importId: ID,
    });
    expect(event()).toMatchObject({ status: "imported", transactionId: "t1", error: null });
    expect(mockNative.cancelled).toEqual([ID]);
    expect(storedTransactions(store)).toEqual(["t1"]);
  });

  it("shares one request between repeated taps, and adds the expense only once it is saved", async () => {
    const store = createStore();
    const response = deferred<ReturnType<typeof makeTransaction>>();
    createApi.mockReturnValue(response.promise);

    const first = approveWalletCandidate(store.dispatch, ID, "food");
    const second = approveWalletCandidate(store.dispatch, ID, "food");
    expect(createApi).toHaveBeenCalledTimes(1);
    expect(storedTransactions(store)).toEqual([]);
    expect(() => rejectWalletCandidate(ID)).toThrow();

    response.resolve(makeTransaction({ id: "t1" }));
    await expect(Promise.all([first, second])).resolves.toEqual(["t1", "t1"]);
    expect(storedTransactions(store)).toEqual(["t1"]);

    // Approving an imported payment again sends nothing.
    await expect(approveWalletCandidate(store.dispatch, ID, "food")).resolves.toBe("t1");
    expect(createApi).toHaveBeenCalledTimes(1);
  });

  it("keeps a failed approval pending, and retries with the same import id", async () => {
    const store = createStore();
    createApi.mockRejectedValueOnce(new Error("Network request failed"));

    await expect(approveWalletCandidate(store.dispatch, ID, "food")).rejects.toBeTruthy();
    expect(event()).toMatchObject({ status: "pending", attempts: 1, error: expect.any(String) });
    expect(storedTransactions(store)).toEqual([]);
    expect(mockNative.cancelled).toEqual([]);

    createApi.mockResolvedValueOnce(makeTransaction({ id: "t1" }));
    await approveWalletCandidate(store.dispatch, ID, "food");
    expect(createApi).toHaveBeenCalledTimes(2);
    expect(createApi.mock.calls.map(([body]) => (body as { importId: string }).importId)).toEqual([ID, ID]);
    expect(event()).toMatchObject({ status: "imported", transactionId: "t1", error: null });
  });

  it("cannot approve a notification that was not read with certainty", async () => {
    const store = createStore();
    mockNative.events = [candidate({ text: "₪42.90 · ₪50.00" })];
    expect(canApprove(event())).toBe(false);
    await expect(approveWalletCandidate(store.dispatch, ID, "food")).rejects.toThrow();
    expect(createApi).not.toHaveBeenCalled();
    expect(event().status).toBe("pending");
  });

  it("rejection creates nothing and is remembered", async () => {
    const store = createStore();
    rejectWalletCandidate(ID);

    expect(event().status).toBe("rejected");
    expect(mockNative.cancelled).toEqual([ID]);
    await expect(approveWalletCandidate(store.dispatch, ID, "food")).rejects.toThrow();
    expect(createApi).not.toHaveBeenCalled();
    expect(storedTransactions(store)).toEqual([]);
  });

  it("an imported payment cannot be rejected", () => {
    mockNative.events = [candidate({ status: "imported", transactionId: "t1" })];
    expect(() => rejectWalletCandidate(ID)).toThrow();
    expect(event().status).toBe("imported");
  });
});
