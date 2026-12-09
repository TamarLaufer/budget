import { api } from "../api/endpoints";
import type { CalRow } from "../statementImport/calStatement";
import { importStatementRows } from "../statementImport/statementImport";
import { matchRow, monthsToCheck } from "../statementImport/statementMatching";
import { createStore } from "../store";
import { makeTransaction } from "../test-utils/fixtures";

jest.mock("../api/endpoints", () => ({ api: { transactions: { create: jest.fn() } } }));
const createApi = api.transactions.create as jest.Mock;

function row(overrides: Partial<CalRow> = {}): CalRow {
  return {
    row: 6,
    transactionDate: "2026-11-03",
    billingDate: "2026-12-10",
    merchant: "TEST מרכול",
    amountAgorot: 7380,
    chargeAgorot: 7380,
    type: "רגילה",
    sector: null,
    note: null,
    status: "charged",
    reason: null,
    importId: "cal-statement:AAAAAAAAAAAAAAAAAAAAAAAA",
    sameInFile: 0,
    ...overrides,
  };
}

describe("matching statement rows with existing records", () => {
  it("recognizes a row imported before by its import id, and offers no other match", () => {
    const earlier = makeTransaction({ id: "t1", amountAgorot: 7380, transactionDate: "2026-11-03", importId: row().importId });
    expect(matchRow(row(), [earlier], [])).toEqual({ imported: earlier, possible: [] });
  });

  it("flags, but does not drop, an expense with the same amount a few days apart", () => {
    const manual = makeTransaction({ id: "t1", amountAgorot: 7380, transactionDate: "2026-11-05", description: "סופר" });
    const far = makeTransaction({ id: "t2", amountAgorot: 7380, transactionDate: "2026-11-10" });
    const other = makeTransaction({ id: "t3", amountAgorot: 7381, transactionDate: "2026-11-03" });
    expect(matchRow(row(), [manual, far, other], [])).toEqual({
      imported: null,
      possible: [{ kind: "expense", fromNotification: false, transaction: manual }],
    });
  });

  it("tells an expense approved from a payment notification apart, and flags a pending notification payment", () => {
    const approved = makeTransaction({ id: "t1", amountAgorot: 7380, transactionDate: "2026-11-03", importId: "wallet:BBBBBBBBBBBBBBBBBBBBBBBB" });
    const pending = { importId: "test:CCCCCCCCCCCCCCCCCCCC", merchant: "TEST", amountAgorot: 7380, date: "2026-11-02" };
    expect(matchRow(row(), [approved], [pending]).possible).toEqual([
      { kind: "expense", fromNotification: true, transaction: approved },
      { kind: "pendingNotification", payment: pending },
    ]);
  });

  it("flags a second identical purchase in the same file", () => {
    expect(matchRow(row({ sameInFile: 1 }), [], []).possible).toEqual([{ kind: "sameInFile" }]);
  });

  it("checks the months around each row's date", () => {
    expect(monthsToCheck([row({ transactionDate: "2026-11-30" }), row({ transactionDate: "2026-12-15" })])).toEqual([
      { year: 2026, month: 11 },
      { year: 2026, month: 12 },
    ]);
    expect(monthsToCheck([row({ transactionDate: "2026-12-30" })])).toEqual([
      { year: 2026, month: 12 },
      { year: 2027, month: 1 },
    ]);
  });
});

describe("importing chosen statement rows", () => {
  beforeEach(() => jest.resetAllMocks());

  it("creates each expense through the API with the row's import id, purchase date and amount", async () => {
    createApi.mockImplementation(async (body) => makeTransaction({ id: body.importId, ...body }));
    const store = createStore();
    const processing = row({ importId: "cal-statement:DDDDDDDDDDDDDDDDDDDDDDDD", billingDate: null, chargeAgorot: null, status: "processing" });
    const outcomes = await importStatementRows(store.dispatch, [
      { row: row(), categoryId: "food" },
      { row: processing, categoryId: "home" },
    ]);
    expect(createApi.mock.calls.map(([body]) => body)).toEqual([
      { type: "EXPENSE", amountAgorot: 7380, categoryId: "food", description: "TEST מרכול", transactionDate: "2026-11-03", importId: row().importId },
      { type: "EXPENSE", amountAgorot: 7380, categoryId: "home", description: "TEST מרכול", transactionDate: "2026-11-03", importId: processing.importId },
    ]);
    expect(outcomes.map((o) => o.ok)).toEqual([true, true]);
    expect(store.getState().transactions.ids).toHaveLength(2);
  });

  it("never sends a row that is not importable", async () => {
    const store = createStore();
    const outcomes = await importStatementRows(store.dispatch, [{ row: row({ status: "unsupported", reason: "chargeDiffers" }), categoryId: "food" }]);
    expect(createApi).not.toHaveBeenCalled();
    expect(outcomes[0]!.ok).toBe(false);
  });

  it("keeps going after a failure, and a retry resends the same import id", async () => {
    const second = row({ importId: "cal-statement:EEEEEEEEEEEEEEEEEEEEEEEE" });
    createApi.mockImplementation(async (body) => {
      if (body.importId === second.importId && createApi.mock.calls.length === 2) throw new Error("network");
      return makeTransaction({ id: body.importId, ...body });
    });
    const store = createStore();
    const first = await importStatementRows(store.dispatch, [
      { row: row(), categoryId: "food" },
      { row: second, categoryId: "food" },
    ]);
    expect(first.map((o) => o.ok)).toEqual([true, false]);
    const retry = await importStatementRows(store.dispatch, [{ row: second, categoryId: "food" }]);
    expect(retry[0]!.ok).toBe(true);
    expect(createApi.mock.calls.map(([body]) => body.importId)).toEqual([row().importId, second.importId, second.importId]);
  });

  it("shares one run between repeated presses", async () => {
    createApi.mockImplementation(async (body) => makeTransaction({ id: body.importId, ...body }));
    const store = createStore();
    const choice = [{ row: row(), categoryId: "food" }];
    const [a, b] = await Promise.all([importStatementRows(store.dispatch, choice), importStatementRows(store.dispatch, choice)]);
    expect(a).toBe(b);
    expect(createApi).toHaveBeenCalledTimes(1);
  });
});
