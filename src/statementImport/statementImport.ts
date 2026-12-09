import type { TransactionDto } from "../../shared/api";
import { messageFromUnknown } from "../api/errorMessage";
import type { AppDispatch } from "../store";
import { createTransaction } from "../store/slices/transactionsSlice";
import type { CalRow } from "./calStatement";

export interface ImportChoice {
  row: CalRow;
  categoryId: string;
}

export type ImportOutcome =
  | { importId: string; ok: true; transaction: TransactionDto }
  | { importId: string; ok: false; error: string };

export const isImportable = (row: CalRow) => row.status === "charged" || row.status === "processing";

let running: Promise<ImportOutcome[]> | null = null;

/**
 * Creates one expense per chosen statement row, one request at a time, through the same
 * authenticated endpoint and import-id idempotency as approved notification payments: a repeated
 * press shares the run in flight, and running it again after a partial failure (or after the app
 * died mid-way) gets the already created expenses back instead of new ones. Each expense reaches
 * the store, and the totals derived from it, only once the server confirmed it.
 */
export function importStatementRows(dispatch: AppDispatch, choices: ImportChoice[]): Promise<ImportOutcome[]> {
  running ??= run(dispatch, choices).finally(() => {
    running = null;
  });
  return running;
}

async function run(dispatch: AppDispatch, choices: ImportChoice[]): Promise<ImportOutcome[]> {
  const outcomes: ImportOutcome[] = [];
  for (const { row, categoryId } of choices) {
    if (!isImportable(row)) {
      outcomes.push({ importId: row.importId, ok: false, error: "This row cannot be imported" });
      continue;
    }
    try {
      const transaction = await dispatch(
        createTransaction({
          type: "EXPENSE",
          // For an importable row the purchase amount is the whole charge (no installments).
          amountAgorot: row.amountAgorot,
          categoryId,
          description: row.merchant,
          transactionDate: row.transactionDate,
          importId: row.importId,
        }),
      ).unwrap();
      outcomes.push({ importId: row.importId, ok: true, transaction });
    } catch (error) {
      outcomes.push({ importId: row.importId, ok: false, error: messageFromUnknown(error) });
    }
  }
  return outcomes;
}
