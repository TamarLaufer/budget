import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import { Alert } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Provider } from "react-redux";

import type { WalletEvent } from "../../modules/payment-capture-test";
import { api } from "../api/endpoints";
import StatementImportScreen from "../screens/StatementImportScreen/StatementImportScreen";
import { calImportId } from "../statementImport/calStatement";
import { createStore } from "../store";
import { loadMe } from "../store/slices/authSlice";
import { fetchCategories } from "../store/slices/catalogSlices";
import { strings } from "../strings/he";
import { buildCalWorkbook, serial } from "../test-utils/calWorkbook";
import { fulfilled, makeCategory, makeTransaction, meWithHousehold, respond } from "../test-utils/fixtures";

const mockNative = { events: [] as WalletEvent[] };

jest.mock("../../modules/payment-capture-test", () => ({
  isPaymentCaptureTestAvailable: true,
  getWalletEvents: () => mockNative.events,
}));
jest.mock("expo-file-system", () => ({ File: { pickFileAsync: jest.fn() } }));
jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  return {
    useFocusEffect: (run: () => void | (() => void)) => useEffect(run, [run]),
    useNavigation: () => ({ isFocused: () => true }),
  };
});
jest.mock("../api/endpoints", () => ({
  api: {
    categories: { list: jest.fn(() => new Promise(() => undefined)) },
    transactions: { list: jest.fn(), create: jest.fn() },
  },
}));

const listApi = api.transactions.list as jest.Mock;
const createApi = api.transactions.create as jest.Mock;

// Invented TEST rows in Cal's layout.
const file = buildCalWorkbook({
  cardLast4: "1234",
  billing: "10/12/2026",
  rows: [
    { serial: serial("2026-11-03"), merchant: "TEST מרכול", amount: "73.8", charge: "73.8" }, // imported before
    { serial: serial("2026-11-20"), merchant: "TEST חשמל", amount: "412.55", charge: "412.55" }, // a manual expense matches
    { serial: serial("2026-11-25"), merchant: "TEST ספרים", amount: "60", charge: "60" },
    { serial: serial("2026-11-26"), merchant: "TEST רהיטים", amount: "1200", charge: "100", type: "תשלומים" },
    { serial: serial("2026-12-07"), merchant: "TEST מאפייה", amount: "34.9" },
  ],
});

beforeEach(() => {
  jest.clearAllMocks();
  mockNative.events = [];
  listApi.mockImplementation(async ({ month }: { month: number }) =>
    month === 11
      ? [
          makeTransaction({ id: "old", amountAgorot: 7380, transactionDate: "2026-11-03", importId: calImportId("1234", "2026-11-03", "TEST מרכול", 7380, 0) }),
          makeTransaction({ id: "manual", amountAgorot: 41255, transactionDate: "2026-11-21", description: "חשמל ידני" }),
        ]
      : [],
  );
  createApi.mockImplementation(async (body) => makeTransaction({ id: body.importId, ...body }));
});

async function renderWithFile() {
  const store = createStore();
  store.dispatch(fulfilled(loadMe, meWithHousehold, undefined));
  respond(store, fetchCategories, [makeCategory({ id: "food", name: "אוכל" }), makeCategory({ id: "home", name: "בית" })], undefined);
  await render(
    <SafeAreaProvider initialMetrics={{ insets: { top: 0, left: 0, right: 0, bottom: 0 }, frame: { x: 0, y: 0, width: 400, height: 800 } }}>
      <Provider store={store}>
        <StatementImportScreen pick={async () => file} />
      </Provider>
    </SafeAreaProvider>,
  );
  await fireEvent.press(screen.getByTestId("statement-pick"));
  return store;
}

// The screen adds invisible bidi marks for right-to-left display; compare the visible text.
const plain = (text: string) => text.replace(/[‎‏⁦-⁩]/g, "");
const bidi = { normalizer: (text: string) => plain(text).trim() };

const rowNotes = (sheetRow: number) =>
  within(screen.getByTestId(`statement-row-${sheetRow}`))
    .queryAllByTestId("statement-row-note")
    .map((n) => plain(n.props.children as string));
const checkbox = (sheetRow: number) => within(screen.getByTestId(`statement-row-${sheetRow}`)).getByRole("checkbox");

describe("StatementImportScreen", () => {
  it("previews the statement: billing vs. transaction dates, past imports, possible matches and unsupported rows", async () => {
    await renderWithFile();
    expect(screen.getByText(/לחיוב ב-10\/12\/2026: 4 עסקאות/, bidi)).toBeTruthy();
    expect(screen.getByText(/בתהליך קליטה \(טרם חויבו, ללא תאריך חיוב\): 1 עסקאות/, bidi)).toBeTruthy();
    const row8 = within(screen.getByTestId("statement-row-8"));
    expect(row8.getByText("עסקה: 25/11/2026", bidi)).toBeTruthy();
    expect(row8.getByText("חיוב: 10/12/2026", bidi)).toBeTruthy();
    const row10 = within(screen.getByTestId("statement-row-10"));
    expect(row10.getByText("עסקה: 07/12/2026", bidi)).toBeTruthy();
    expect(row10.getByText(strings.STATEMENT_BILL_PENDING, bidi)).toBeTruthy();

    expect(rowNotes(6)).toEqual([strings.STATEMENT_ALREADY]);
    expect(rowNotes(7)[0]).toContain("חשמל ידני");
    expect(rowNotes(9)[0]).toContain("סכום החיוב שונה");
    expect(rowNotes(8)).toEqual([]);
    for (const sheetRow of [6, 9]) {
      expect(checkbox(sheetRow).props.accessibilityState).toMatchObject({ disabled: true });
    }
  });

  it("creates only the chosen, unflagged rows after an explicit confirmation", async () => {
    const store = await renderWithFile();
    await fireEvent.press(screen.getByTestId("statement-select-unflagged"));
    // The book shop and the bakery: not the earlier import, the matched or the installment row.
    expect(plain(screen.getByTestId("statement-selected").props.children)).toMatch(/^נבחרו 2 עסקאות, .*94\.90/);
    // A category is needed first.
    expect(screen.getByTestId("statement-import-confirm").props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByText("אוכל"));

    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await fireEvent.press(screen.getByTestId("statement-import-confirm"));
    expect(createApi).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0]![2]!;
    await act(async () => buttons.find((b) => b.text === strings.STATEMENT_CONFIRM_ACTION)!.onPress!());
    alert.mockRestore();

    expect(createApi.mock.calls.map(([body]) => [body.description, body.amountAgorot, body.transactionDate, body.categoryId])).toEqual([
      ["TEST ספרים", 6000, "2026-11-25", "food"],
      ["TEST מאפייה", 3490, "2026-12-07", "food"],
    ]);
    expect(store.getState().transactions.ids).toHaveLength(2);
    expect(screen.getByText(/נרשמו 2 הוצאות/, bidi)).toBeTruthy();
  });

  it("lets a flagged row be chosen deliberately, and says so in the confirmation", async () => {
    await renderWithFile();
    await fireEvent.press(checkbox(7));
    await fireEvent.press(screen.getByText("בית"));
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await fireEvent.press(screen.getByTestId("statement-import-confirm"));
    expect(alert.mock.calls[0]![1]).toBe("1 מהן מסומנות כהתאמה אפשרית לתשלום קיים.");
    alert.mockRestore();
    expect(createApi).not.toHaveBeenCalled();
  });

  it("refuses a file that is not a Cal export", async () => {
    await render(
      <SafeAreaProvider initialMetrics={{ insets: { top: 0, left: 0, right: 0, bottom: 0 }, frame: { x: 0, y: 0, width: 400, height: 800 } }}>
        <Provider store={createStore()}>
          <StatementImportScreen pick={async () => new Uint8Array([1, 2, 3])} />
        </Provider>
      </SafeAreaProvider>,
    );
    await fireEvent.press(screen.getByTestId("statement-pick"));
    expect(screen.getByText(strings.STATEMENT_ERRORS.unreadable!)).toBeTruthy();
    expect(screen.queryByTestId("statement-summary")).toBeNull();
  });
});
