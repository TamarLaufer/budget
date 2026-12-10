import type { DocumentSnapshot, Query, Transaction as FirestoreTransaction } from "firebase-admin/firestore";

import { inHousehold, read } from "../db/collections.js";
import { RecordNotFound } from "../db/errors.js";
import { FirestoreCode, fields, firestoreCode, getDb, toDate, type Tx } from "../db/firestore.js";
import { keyedId, newId } from "../db/ids.js";
import type { StoredTransaction, Transaction, TransactionType, UserRow } from "../db/models.js";
import { dateOnlyToDate, dateToDateOnly } from "../utils/dates.js";
import { findRows } from "./usersRepository.js";

/**
 * households/{householdId}/transactions/{id}. The calendar date is stored as "YYYY-MM-DD", which
 * sorts and range-filters correctly as a string. A transaction created by an import has the id
 * keyedId("import", importId): that is what makes an import id unique per household.
 */
const transactions = (householdId: string) => inHousehold(householdId, "transactions");
export const importedTransactionId = (importId: string) => keyedId("import", importId);

export type TransactionWithCreator = Transaction & { createdBy: UserRow };

/** Upper bound on list size so a single request cannot pull an unbounded result set. */
export const TRANSACTION_LIST_LIMIT = 1000;
const PAGE_SIZE = 500;

export interface TransactionFilter {
  dateRange?: { gte: Date; lt: Date };
  categoryId?: string;
  type?: TransactionType;
  search?: string;
}

function toTransaction(householdId: string, doc: DocumentSnapshot): Transaction {
  const d = fields<StoredTransaction>(doc);
  return {
    id: doc.id,
    householdId,
    createdByUserId: d.createdByUserId,
    type: d.type,
    amountAgorot: d.amountAgorot,
    categoryId: d.categoryId ?? null,
    subCategoryId: d.subCategoryId ?? null,
    description: d.description ?? null,
    transactionDate: dateOnlyToDate(d.transactionDate),
    paymentMethodId: d.paymentMethodId ?? null,
    incomeSource: d.incomeSource ?? null,
    importId: d.importId ?? null,
    createdAt: toDate(d.createdAt),
    updatedAt: toDate(d.updatedAt),
  };
}

/** A creator who is no longer readable still has an id to show; this never happens in practice. */
const unknownUser = (id: string): UserRow => ({ id, email: "", displayName: null });

async function withCreators(rows: Transaction[]): Promise<TransactionWithCreator[]> {
  const creators = await findRows(rows.map((t) => t.createdByUserId));
  return rows.map((t) => ({ ...t, createdBy: creators.get(t.createdByUserId) ?? unknownUser(t.createdByUserId) }));
}

/** Newest first, with a unique tie-breaker: the app's order (compareTransactions in transactionsSlice). */
export const newestFirst = (a: Transaction, b: Transaction) =>
  b.transactionDate.getTime() - a.transactionDate.getTime() ||
  b.createdAt.getTime() - a.createdAt.getTime() ||
  (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

function matches(t: Transaction, filter: TransactionFilter): boolean {
  if (filter.categoryId && t.categoryId !== filter.categoryId) return false;
  if (filter.type && t.type !== filter.type) return false;
  if (filter.search) {
    const needle = filter.search.toLocaleLowerCase();
    const found = [t.description, t.incomeSource].some((text) => text?.toLocaleLowerCase().includes(needle));
    if (!found) return false;
  }
  return true;
}

function dateQuery(householdId: string, range?: { gte: Date; lt: Date }): Query {
  let query: Query = transactions(householdId);
  if (range) {
    query = query
      .where("transactionDate", ">=", dateToDateOnly(range.gte))
      .where("transactionDate", "<", dateToDateOnly(range.lt));
  }
  return query.orderBy("transactionDate", "desc");
}

/**
 * The newest TRANSACTION_LIST_LIMIT transactions matching the filter. Only the date range is a
 * Firestore query (no composite index needed); category, type and the case-insensitive text
 * search are applied here. Pages are read newest date first, and reading stops once the limit is
 * reached and the date has moved past the last one kept, so ties on that date are still ordered
 * correctly.
 */
export async function list(householdId: string, filter: TransactionFilter): Promise<TransactionWithCreator[]> {
  const found: Transaction[] = [];
  let last: DocumentSnapshot | undefined;
  for (;;) {
    let page = dateQuery(householdId, filter.dateRange).limit(PAGE_SIZE);
    if (last) page = page.startAfter(last);
    const snapshot = await page.get();
    for (const doc of snapshot.docs) {
      const t = toTransaction(householdId, doc);
      if (matches(t, filter)) found.push(t);
    }
    last = snapshot.docs.at(-1);
    if (snapshot.size < PAGE_SIZE) break;
    if (found.length >= TRANSACTION_LIST_LIMIT) {
      const cutoff = found[TRANSACTION_LIST_LIMIT - 1]!.transactionDate.getTime();
      if (dateOnlyToDate(fields<StoredTransaction>(last!).transactionDate).getTime() < cutoff) break;
    }
  }
  return withCreators(found.sort(newestFirst).slice(0, TRANSACTION_LIST_LIMIT));
}

export async function findInHousehold(householdId: string, transactionId: string, tx?: Tx): Promise<TransactionWithCreator | null> {
  const doc = await read(transactions(householdId).doc(transactionId), tx);
  if (!doc.exists) return null;
  return (await withCreators([toTransaction(householdId, doc)]))[0]!;
}

export interface TransactionData {
  type: TransactionType;
  amountAgorot: number;
  categoryId: string | null;
  subCategoryId: string | null;
  description: string | null;
  transactionDate: Date;
  paymentMethodId: string | null;
  incomeSource: string | null;
}

const stored = (data: TransactionData) => ({ ...data, transactionDate: dateToDateOnly(data.transactionDate) });

export function findByImportId(householdId: string, importId: string): Promise<TransactionWithCreator | null> {
  return findInHousehold(householdId, importedTransactionId(importId));
}

/**
 * Creates a transaction. With an import id, the create and the check that the id is unused are
 * one transaction on the import's document: of two concurrent submissions of the same import,
 * one creates it and the other gets `created: false` and the transaction the first one created.
 */
export async function create(
  householdId: string,
  createdByUserId: string,
  data: TransactionData,
  importId: string | null = null,
): Promise<{ transaction: TransactionWithCreator; created: boolean }> {
  const now = new Date();
  const ref = transactions(householdId).doc(importId ? importedTransactionId(importId) : newId());
  const record = { ...stored(data), createdByUserId, importId, createdAt: now, updatedAt: now };
  const created = await getDb().runTransaction(async (tx: FirestoreTransaction) => {
    if (importId && (await tx.get(ref)).exists) return false;
    tx.create(ref, record);
    return true;
  });
  const transaction = await findInHousehold(householdId, ref.id);
  if (!transaction) throw new RecordNotFound("Transaction");
  return { transaction, created };
}

export async function update(householdId: string, transactionId: string, data: TransactionData): Promise<TransactionWithCreator> {
  const ref = transactions(householdId).doc(transactionId);
  try {
    await ref.update({ ...stored(data), updatedAt: new Date() });
  } catch (error) {
    if (firestoreCode(error) === FirestoreCode.NOT_FOUND) throw new RecordNotFound("Transaction");
    throw error;
  }
  const transaction = await findInHousehold(householdId, transactionId);
  if (!transaction) throw new RecordNotFound("Transaction");
  return transaction;
}

export async function remove(householdId: string, transactionId: string): Promise<void> {
  await transactions(householdId).doc(transactionId).delete();
}

/** Total expenses of one category within a date range, in integer agorot. Income never counts. */
export async function sumExpenses(householdId: string, categoryId: string, dateRange: { gte: Date; lt: Date }): Promise<number> {
  const snapshot = await dateQuery(householdId, dateRange).get();
  let total = 0;
  for (const doc of snapshot.docs) {
    const t = fields<StoredTransaction>(doc);
    if (t.type === "EXPENSE" && t.categoryId === categoryId) total += t.amountAgorot;
  }
  return total;
}

export interface ExportSnapshot {
  transactions: TransactionWithCreator[];
  categoryNames: Map<string, string>;
  subCategoryNames: Map<string, string>;
  paymentMethodNames: Map<string, string>;
}

/** Every transaction of the household with the names it refers to, read as one consistent snapshot. */
export async function readForExport(householdId: string): Promise<ExportSnapshot> {
  const names = (docs: DocumentSnapshot[]) => new Map(docs.map((doc) => [doc.id, doc.get("name") as string]));
  const [rows, categories, subCategories, paymentMethods] = await getDb().runTransaction(
    async (tx) =>
      Promise.all([
        tx.get(transactions(householdId)),
        tx.get(inHousehold(householdId, "categories")),
        tx.get(inHousehold(householdId, "subCategories")),
        tx.get(inHousehold(householdId, "paymentMethods")),
      ]),
    { readOnly: true },
  );
  return {
    transactions: await withCreators(rows.docs.map((doc) => toTransaction(householdId, doc))),
    categoryNames: names(categories.docs),
    subCategoryNames: names(subCategories.docs),
    paymentMethodNames: names(paymentMethods.docs),
  };
}
