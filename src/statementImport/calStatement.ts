import { sha256Base64url } from "./sha256";
import type { SheetCell, SheetRows } from "./xlsxSheet";

/**
 * Cal's "פירוט חיובים לכרטיס" Excel export, as verified on a real export (December 2026):
 *
 *   row 1  "פירוט עסקאות לחשבון … לכרטיס … המסתיים ב-NNNN"
 *   row 3  "עסקאות לחיוב ב-DD/MM/YYYY: N,NNN.NN ₪"   the statement's billing date and total
 *   row 4  "עסקאות בתהליך קליטה NN.NN ₪"              total of transactions not yet charged
 *   row 5  column headers (below)
 *   rows   one per transaction: date serial (d/m/yy), merchant, amounts formatted [$₪]
 *   last   a disclaimer paragraph
 *
 * Only the two row kinds seen in that export are importable: a charged ordinary purchase
 * (type "רגילה", charge equal to the purchase amount) and a purchase still being processed
 * (type "רכישה רגילה", note "עסקה בקליטה", no charge yet). Installments, refunds, foreign
 * currency, or any other type were not in the sample, so such rows are shown but never imported:
 * their charge may be one installment of a larger purchase, or not an expense at all.
 *
 * The statement's totals are cross-checked against its rows and are never rows themselves.
 */

export const CAL_HEADERS = {
  A: "תאריך עסקה",
  B: "שם בית עסק",
  C: "סכום עסקה",
  D: "סכום חיוב",
  E: "סוג עסקה",
  F: "ענף",
  G: "הערות",
} as const;

const CHARGED_TYPE = "רגילה";
const PROCESSING_TYPE = "רכישה רגילה";
const PROCESSING_NOTE = "עסקה בקליטה";

export type UnsupportedReason = "refund" | "chargeDiffers" | "unknownType" | "notShekels";

export interface CalRow {
  /** Row number in the sheet, for display and stable ordering. */
  row: number;
  /** "YYYY-MM-DD": when the purchase was made. This becomes the expense's date. */
  transactionDate: string;
  /** "YYYY-MM-DD" of the statement that charges it; null while the purchase is still processing. */
  billingDate: string | null;
  merchant: string;
  /** The purchase amount ("סכום עסקה"). */
  amountAgorot: number;
  /** The amount charged on this statement ("סכום חיוב"); null while processing. */
  chargeAgorot: number | null;
  type: string;
  sector: string | null;
  note: string | null;
  status: "charged" | "processing" | "unsupported";
  reason: UnsupportedReason | null;
  /** Stable across exports of the same card: see calImportId. */
  importId: string;
  /** Earlier rows in this file with the same date, merchant and amount. */
  sameInFile: number;
  /**
   * Rows in this file (this one included) with the same date, merchant and amount. Cal's export
   * has no reference number or time, so when this is above 1 nothing in the file tells the
   * purchases apart: each gets its own import id by its order, and all are flagged for review.
   */
  identicalInFile: number;
}

export interface CalStatement {
  cardLast4: string;
  billingDate: string;
  chargedTotalAgorot: number;
  processingTotalAgorot: number;
  rows: CalRow[];
}

export type CalParseError = "notCal" | "headers" | "badRow" | "totalsMismatch";

export class CalStatementError extends Error {
  constructor(readonly code: CalParseError, message: string) {
    super(message);
  }
}

const norm = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();

/** "1,234.50" → 123450; null unless it is an exact amount in agorot. */
function agorotFromText(text: string): number | null {
  if (!/^-?\d{1,3}(,\d{3})*(\.\d{1,2})?$|^-?\d+(\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.replace(/,/g, "").split(".");
  const sign = whole!.startsWith("-") ? -1 : 1;
  return sign * (Math.abs(Number(whole)) * 100 + Number(fraction.padEnd(2, "0")));
}

function agorotFromCell(cell: SheetCell | undefined): number | null {
  if (!cell || cell.kind !== "number") return null;
  return agorotFromText(cell.value);
}

const isShekelFormat = (cell: SheetCell) => cell.numFmt !== null && cell.numFmt.includes("₪");

function dateFromSerial(cell: SheetCell | undefined): string | null {
  // A whole day number. Cal writes "46327"; a copy re-saved by Google Sheets writes "46327.0".
  // A real time-of-day fraction is not expected in a date column, so it is not accepted.
  if (!cell || cell.kind !== "number" || !/^\d{5}(\.0+)?$/.test(cell.value)) return null;
  // Excel's day 0 is 1899-12-30 (1900 date system); these serials are all far past 1900-03-01.
  const date = new Date(Date.UTC(1899, 11, 30) + Number(cell.value) * 86_400_000);
  return date.toISOString().slice(0, 10);
}

function dateFromDdMmYyyy(text: string): string {
  const [d, m, y] = text.split("/");
  return `${y}-${m}-${d}`;
}

/**
 * The import id of a statement row: the card, the purchase date, merchant and amount, and how many
 * identical purchases came before it in the same file. Neither the billing date nor the row's
 * status are part of it, so a purchase imported while it was processing is recognized when it
 * later appears charged.
 *
 * Limit: the export has no transaction reference, so two genuinely different purchases with the
 * same card, date, merchant and amount are told apart only by their order within one file. If
 * they appear in different exports, the later one gets the earlier one's id. That is why a row
 * matched by id is shown as "already imported" with that caveat, never silently dropped.
 */
export function calImportId(cardLast4: string, transactionDate: string, merchant: string, amountAgorot: number, sameInFile: number) {
  return `cal-statement:${sha256Base64url(`cal-statement|v1|${cardLast4}|${transactionDate}|${norm(merchant)}|${amountAgorot}|${sameInFile}`)}`;
}

export function parseCalStatement(rows: SheetRows): CalStatement {
  const text = (r: number, c = "A") => {
    const cell = rows.get(r)?.get(c);
    return cell?.kind === "string" ? norm(cell.value) : "";
  };
  const card = /^פירוט עסקאות לחשבון .+ לכרטיס .+ המסתיים ב-(\d{4})$/.exec(text(1));
  const billing = /^עסקאות לחיוב ב-(\d{2}\/\d{2}\/\d{4}): ([\d,]+\.\d{2}) ₪$/.exec(text(3));
  const processing = /^עסקאות בתהליך קליטה ([\d,]+(?:\.\d{1,2})?) ₪$/.exec(text(4));
  if (!card || !billing || !processing) throw new CalStatementError("notCal", "This is not a Cal card statement export");

  for (const [column, label] of Object.entries(CAL_HEADERS)) {
    if (text(5, column) !== label) throw new CalStatementError("headers", "The statement's columns are not the expected ones");
  }

  const billingDate = dateFromDdMmYyyy(billing[1]!);
  const result: CalRow[] = [];
  const seen = new Map<string, number>();
  const rowNumbers = [...rows.keys()].filter((r) => r > 5).sort((a, b) => a - b);
  for (const r of rowNumbers) {
    const cells = rows.get(r)!;
    const transactionDate = dateFromSerial(cells.get("A"));
    if (!transactionDate) {
      // Only text may follow the table (the disclaimer); an amount without a date is not understood.
      if ([...cells.values()].some((c) => c.kind === "number")) throw new CalStatementError("badRow", `Row ${r} has no date`);
      continue;
    }
    const merchant = text(r, "B");
    const amountAgorot = agorotFromCell(cells.get("C"));
    const chargeCell = cells.get("D");
    const chargeAgorot = agorotFromCell(chargeCell);
    if (!merchant || amountAgorot === null || (chargeCell && chargeAgorot === null)) {
      throw new CalStatementError("badRow", `Row ${r} could not be read`);
    }
    const type = text(r, "E");
    const note = text(r, "G") || null;
    const shekels = [cells.get("C")!, chargeCell].every((c) => !c || isShekelFormat(c));

    let status: CalRow["status"] | undefined;
    let reason: UnsupportedReason | null = null;
    if (!shekels) reason = "notShekels";
    else if (amountAgorot <= 0 || (chargeAgorot !== null && chargeAgorot <= 0)) reason = "refund";
    else if (chargeAgorot !== null && chargeAgorot !== amountAgorot) reason = "chargeDiffers";
    else if (chargeAgorot !== null && type === CHARGED_TYPE && note === null) status = "charged";
    else if (chargeAgorot === null && type === PROCESSING_TYPE && note === PROCESSING_NOTE) status = "processing";
    else reason = "unknownType";
    status ??= "unsupported";

    const key = `${transactionDate}|${norm(merchant)}|${amountAgorot}`;
    const sameInFile = seen.get(key) ?? 0;
    seen.set(key, sameInFile + 1);
    result.push({
      identicalInFile: 0,
      row: r,
      transactionDate,
      billingDate: chargeAgorot === null ? null : billingDate,
      merchant,
      amountAgorot,
      chargeAgorot,
      type,
      sector: text(r, "F") || null,
      note,
      status,
      reason,
      importId: calImportId(card[1]!, transactionDate, merchant, amountAgorot, sameInFile),
      sameInFile,
    });
  }

  for (const row of result) row.identicalInFile = seen.get(`${row.transactionDate}|${norm(row.merchant)}|${row.amountAgorot}`)!;

  // The statement's own totals must equal its rows; otherwise the file was not understood.
  const chargedTotalAgorot = agorotFromText(billing[2]!)!;
  const processingTotalAgorot = agorotFromText(processing[1]!)!;
  const charged = result.reduce((sum, row) => sum + (row.chargeAgorot ?? 0), 0);
  const inProcess = result.reduce((sum, row) => sum + (row.chargeAgorot === null ? row.amountAgorot : 0), 0);
  if (charged !== chargedTotalAgorot || inProcess !== processingTotalAgorot) {
    throw new CalStatementError("totalsMismatch", "The rows do not add up to the statement's totals");
  }
  return { cardLast4: card[1]!, billingDate, chargedTotalAgorot, processingTotalAgorot, rows: result };
}
