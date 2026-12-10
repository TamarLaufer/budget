import type { TransactionDto } from "../../shared/api";
import type { CalRow } from "./calStatement";

/**
 * How a statement row relates to what the household already has. Nothing here merges or drops a
 * row: an exact import-id match means this very record was imported before (the server would
 * return that expense again); everything else is only a flag for the user to look at.
 */

/** A captured payment notification still waiting for approval, reduced to what matching needs. */
export interface PendingNotificationPayment {
  importId: string;
  merchant: string;
  amountAgorot: number;
  /** "YYYY-MM-DD" */
  date: string;
}

export type PossibleMatch =
  | { kind: "expense"; fromNotification: boolean; transaction: TransactionDto }
  | { kind: "pendingNotification"; payment: PendingNotificationPayment }
  /** This row and `count - 1` others in the file are identical and have no reference to tell them apart. */
  | { kind: "sameInFile"; count: number };

export interface RowMatch {
  /** The expense this exact record already created, if any. */
  imported: TransactionDto | null;
  possible: PossibleMatch[];
}

/** Days apart within which an equal amount is worth a second look (e.g. posting delays). */
export const MATCH_WINDOW_DAYS = 3;

const NOTIFICATION_PREFIXES = ["wallet:", "test:"];

function daysApart(a: string, b: string): number {
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
}

export function matchRow(row: CalRow, expenses: TransactionDto[], pending: PendingNotificationPayment[]): RowMatch {
  const imported = expenses.find((t) => t.importId === row.importId) ?? null;
  if (imported) return { imported, possible: [] };
  const near = (amount: number, date: string) =>
    amount === row.amountAgorot && daysApart(date, row.transactionDate) <= MATCH_WINDOW_DAYS;
  const possible: PossibleMatch[] = [
    ...expenses
      .filter((t) => t.type === "EXPENSE" && near(t.amountAgorot, t.transactionDate))
      .map((transaction): PossibleMatch => ({
        kind: "expense",
        fromNotification: NOTIFICATION_PREFIXES.some((p) => transaction.importId?.startsWith(p)),
        transaction,
      })),
    ...pending.filter((p) => near(p.amountAgorot, p.date)).map((payment): PossibleMatch => ({ kind: "pendingNotification", payment })),
  ];
  if (row.identicalInFile > 1) possible.push({ kind: "sameInFile", count: row.identicalInFile });
  return { imported: null, possible };
}

/** The calendar months to load expenses for: every row's date, widened by the match window. */
export function monthsToCheck(rows: CalRow[]): { year: number; month: number }[] {
  const keys = new Set<string>();
  for (const row of rows) {
    for (const offset of [-MATCH_WINDOW_DAYS, 0, MATCH_WINDOW_DAYS]) {
      const d = new Date(Date.parse(`${row.transactionDate}T00:00:00Z`) + offset * 86_400_000);
      keys.add(`${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`);
    }
  }
  return [...keys].sort().map((k) => {
    const [year, month] = k.split("-").map(Number);
    return { year: year!, month: month! };
  });
}
