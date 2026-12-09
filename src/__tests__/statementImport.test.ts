import { api } from "../api/endpoints";
import { parseCalStatement, type CalRow } from "../statementImport/calStatement";
import { importStatementRows } from "../statementImport/statementImport";
import { matchRow, monthsToCheck } from "../statementImport/statementMatching";
import { readFirstSheet } from "../statementImport/xlsxSheet";
import { createStore } from "../store";
import { strings } from "../strings/he";
import { buildCalWorkbook, serial, type CalTestRow } from "../test-utils/calWorkbook";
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
    identicalInFile: 1,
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

  it("flags every member of a group of identical purchases in the same file", () => {
    expect(matchRow(row({ sameInFile: 0, identicalInFile: 2 }), [], []).possible).toEqual([{ kind: "sameInFile", count: 2 }]);
    expect(matchRow(row({ sameInFile: 1, identicalInFile: 2 }), [], []).possible).toEqual([{ kind: "sameInFile", count: 2 }]);
    expect(matchRow(row(), [], []).possible).toEqual([]);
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

/**
 * Regression: two genuinely different purchases with the same card, date, merchant and amount
 * (e.g. two coffees). Cal's export has no reference number or time to tell them apart.
 */
describe("two identical purchases on the same card, date, merchant and amount", () => {
  const coffee: CalTestRow = { serial: serial("2026-11-03"), merchant: "TEST קפה", amount: "14", charge: "14" };
  const other: CalTestRow = { serial: serial("2026-11-04"), merchant: "TEST מרכול", amount: "50", charge: "50" };
  const statement = (rows: CalTestRow[], billing = "10/12/2026") =>
    parseCalStatement(readFirstSheet(buildCalWorkbook({ cardLast4: "1234", billing, rows })).rows);
  const created = () => createApi.mock.calls.map(([body]) => makeTransaction({ id: body.importId, ...body }));

  beforeEach(() => {
    jest.resetAllMocks();
    createApi.mockImplementation(async (body) => makeTransaction({ id: body.importId, ...body }));
  });

  it("keeps both as separate, importable records, each flagged for review", () => {
    const [first, second] = statement([coffee, coffee, other]).rows;
    expect(first!.importId).not.toBe(second!.importId);
    for (const r of [first!, second!]) {
      expect(r.status).toBe("charged");
      expect(matchRow(r, [], [])).toEqual({ imported: null, possible: [{ kind: "sameInFile", count: 2 }] });
    }
  });

  it("creates two expenses when both are chosen, and re-importing the file creates nothing more", async () => {
    const rows = statement([coffee, coffee, other]).rows.slice(0, 2);
    const store = createStore();
    await importStatementRows(store.dispatch, rows.map((r) => ({ row: r, categoryId: "food" })));
    expect(createApi).toHaveBeenCalledTimes(2);
    expect(store.getState().transactions.ids).toHaveLength(2);

    // The same file again: both are recognized by their ids, so neither can be chosen again.
    const again = statement([coffee, coffee, other]).rows;
    expect(again.slice(0, 2).map((r) => matchRow(r, created(), []).imported?.id)).toEqual(rows.map((r) => r.importId));
    expect(matchRow(again[2]!, created(), []).imported).toBeNull();
  });

  it("does not hide the second one after only the first was imported", async () => {
    const [first, second] = statement([coffee, coffee]).rows;
    await importStatementRows(createStore().dispatch, [{ row: first!, categoryId: "food" }]);
    const match = matchRow(second!, created(), []);
    expect(match.imported).toBeNull();
    expect(match.possible.map((p) => p.kind)).toEqual(["expense", "sameInFile"]);
  });

  it("cannot tell them apart across exports, so an id match is shown with that caveat rather than trusted silently", async () => {
    // First export: one coffee, imported. A later export holds a second, identical coffee only.
    const [earlier] = statement([coffee]).rows;
    await importStatementRows(createStore().dispatch, [{ row: earlier!, categoryId: "food" }]);
    const [later] = statement([coffee], "10/01/2027").rows;
    expect(later!.importId).toBe(earlier!.importId);
    expect(matchRow(later!, created(), []).imported).not.toBeNull();
    // The preview says the match is by date, merchant and amount only, and how to add a separate one.
    expect(strings.STATEMENT_ALREADY).toContain("אסמכתא");
    expect(strings.STATEMENT_ALREADY).toContain("ידנית");
  });
});
