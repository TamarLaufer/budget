import { calImportId, CalStatementError, parseCalStatement, type CalStatement } from "../statementImport/calStatement";
import { sha256Base64url } from "../statementImport/sha256";
import { readFirstSheet, UnreadableWorkbookError } from "../statementImport/xlsxSheet";
import { buildCalWorkbook, serial, type CalTestWorkbook } from "../test-utils/calWorkbook";

// Invented TEST rows in the layout of a real Cal export: no real transactions.
const NOV_3 = serial("2026-11-03");
const NOV_20 = serial("2026-11-20");
const DEC_7 = serial("2026-12-07");

const parse = (spec: CalTestWorkbook): CalStatement => parseCalStatement(readFirstSheet(buildCalWorkbook(spec)).rows);
const failure = (spec: CalTestWorkbook) => {
  try {
    parse(spec);
  } catch (e) {
    return e instanceof CalStatementError ? e.code : e;
  }
  return null;
};

const ordinary: CalTestWorkbook = {
  cardLast4: "1234",
  billing: "10/12/2026",
  rows: [
    { serial: NOV_3, merchant: "TEST מרכול", amount: "73.8", charge: "73.8", sector: "מזון ומשקאות" },
    { serial: NOV_20, merchant: "TEST חברת חשמל", amount: "412.55", charge: "412.55", sector: "חשמל ומים" },
    { serial: DEC_7, merchant: "TEST מאפייה", amount: "34.9" },
  ],
};

describe("Cal statement export", () => {
  it("reads each transaction with its purchase date, billing date and exact agorot", () => {
    const statement = parse(ordinary);
    expect(statement).toMatchObject({ cardLast4: "1234", billingDate: "2026-12-10", chargedTotalAgorot: 48635, processingTotalAgorot: 3490 });
    expect(statement.rows.map(({ transactionDate, billingDate, merchant, amountAgorot, chargeAgorot, status }) => ({
      transactionDate,
      billingDate,
      merchant,
      amountAgorot,
      chargeAgorot,
      status,
    }))).toEqual([
      { transactionDate: "2026-11-03", billingDate: "2026-12-10", merchant: "TEST מרכול", amountAgorot: 7380, chargeAgorot: 7380, status: "charged" },
      { transactionDate: "2026-11-20", billingDate: "2026-12-10", merchant: "TEST חברת חשמל", amountAgorot: 41255, chargeAgorot: 41255, status: "charged" },
      // Still processing: a real purchase, but with no billing date yet.
      { transactionDate: "2026-12-07", billingDate: null, merchant: "TEST מאפייה", amountAgorot: 3490, chargeAgorot: null, status: "processing" },
    ]);
  });

  it("never turns the statement's totals or disclaimer into rows", () => {
    const statement = parse(ordinary);
    expect(statement.rows).toHaveLength(3);
    expect(statement.rows.every((r) => r.merchant.startsWith("TEST "))).toBe(true);
  });

  it("gives every row a valid import id that survives the purchase moving from processing to charged", () => {
    const before = parse(ordinary).rows[2]!;
    const later = parse({
      cardLast4: "1234",
      billing: "10/01/2027",
      rows: [{ serial: DEC_7, merchant: "TEST מאפייה", amount: "34.9", charge: "34.9" }],
    }).rows[0]!;
    expect(later.status).toBe("charged");
    expect(later.importId).toBe(before.importId);
    for (const row of parse(ordinary).rows) expect(row.importId).toMatch(/^[a-z][a-z0-9-]{0,19}:[A-Za-z0-9_-]{16,100}$/);
  });

  it("treats a repeated identical purchase (and a new monthly charge) as separate records", () => {
    const rows = parse({
      rows: [
        { serial: NOV_3, merchant: "TEST קפה", amount: "12", charge: "12" },
        { serial: NOV_3, merchant: "TEST קפה", amount: "12", charge: "12" },
        { serial: DEC_7, merchant: "TEST קפה", amount: "12", charge: "12" },
      ],
    }).rows;
    expect(rows.map((r) => r.sameInFile)).toEqual([0, 1, 0]);
    expect(rows.map((r) => r.identicalInFile)).toEqual([2, 2, 1]);
    expect(new Set(rows.map((r) => r.importId)).size).toBe(3);
  });

  it("reads a copy re-saved by Google Sheets, whose dates are written as whole numbers with \".0\"", () => {
    const copy = parse({ ...ordinary, rows: ordinary.rows.map((r) => ({ ...r, serial: `${r.serial}.0` })) });
    expect(copy.rows.map((r) => [r.transactionDate, r.importId])).toEqual(parse(ordinary).rows.map((r) => [r.transactionDate, r.importId]));
  });

  it("rejects a date with a time of day instead of rounding it", () => {
    expect(failure({ ...ordinary, rows: [{ ...ordinary.rows[0]!, serial: `${NOV_3}.5` }] })).toBe("badRow");
  });

  it("keys ids by card, so the same purchase on another card is a different record", () => {
    expect(calImportId("1234", "2026-11-03", "TEST", 100, 0)).not.toBe(calImportId("9999", "2026-11-03", "TEST", 100, 0));
  });

  it.each([
    ["an installment (charge differs from the purchase amount)", { amount: "1200", charge: "100", type: "תשלומים" }, "chargeDiffers"],
    ["a refund", { amount: "-50", charge: "-50", type: "זיכוי" }, "refund"],
    ["an unverified transaction type", { amount: "50", charge: "50", type: "הוראת קבע" }, "unknownType"],
    ["a foreign-currency amount", { amount: "50", charge: "50", amountFormat: "dollar" as const }, "notShekels"],
  ])("shows %s but never makes it importable", (_, row, reason) => {
    // Alongside an ordinary purchase, so the statement's total stays positive.
    const [regular, parsed] = parse({
      rows: [{ serial: NOV_3, merchant: "TEST רגילה", amount: "100", charge: "100" }, { serial: NOV_3, merchant: "TEST", ...row }],
    }).rows;
    expect(regular!.status).toBe("charged");
    expect(parsed).toMatchObject({ status: "unsupported", reason });
  });

  it.each([
    ["totals that do not match the rows", { ...ordinary, chargedTotal: "999.00" }, "totalsMismatch"],
    ["different columns", { ...ordinary, headers: ["תאריך עסקה", "שם בית עסק", "סכום חיוב", "סכום עסקה", "סוג עסקה", "ענף", "הערות"] }, "headers"],
    ["another card company's layout", { ...ordinary, billing: "December" }, "notCal"],
  ])("rejects a file with %s instead of guessing", (_, spec, code) => {
    expect(failure(spec)).toBe(code);
  });

  it("rejects a file that is not a workbook", () => {
    expect(() => readFirstSheet(new Uint8Array([1, 2, 3]))).toThrow(UnreadableWorkbookError);
  });
});

describe("sha256Base64url", () => {
  // Reference digests from Node's crypto (createHash("sha256").digest("base64url")).
  it.each([
    ["", "47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU"],
    ["abc", "ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0"],
    ["cal-statement|v1|1234|2026-11-03|מרכול|7380|0", "wg9KW_qmccrwufOcztQuzb-C8OPUsL7KWUKFsASDwOk"],
    ["x".repeat(200), "qiDCPjIBg0BQZ54diJQbmm_tBVfJpwXLLDFeLmP9SG0"],
  ])("matches the standard SHA-256 of %j", (text, expected) => {
    expect(sha256Base64url(text)).toBe(expected);
  });
});
