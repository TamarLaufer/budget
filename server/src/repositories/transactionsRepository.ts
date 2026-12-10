import { getPrisma, type Db } from "../db/prisma.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { TransactionType } from "../generated/prisma/enums.js";
import { userSelect } from "./membersRepository.js";

const withCreator = { createdBy: { select: userSelect } } as const;

/** Upper bound on list size so a single request cannot pull an unbounded result set. */
export const TRANSACTION_LIST_LIMIT = 1000;

export interface TransactionFilter {
  dateRange?: { gte: Date; lt: Date };
  categoryId?: string;
  type?: TransactionType;
  search?: string;
}

export function list(householdId: string, filter: TransactionFilter, db: Db = getPrisma()) {
  const where: Prisma.TransactionWhereInput = {
    householdId,
    ...(filter.dateRange ? { transactionDate: filter.dateRange } : {}),
    ...(filter.categoryId ? { categoryId: filter.categoryId } : {}),
    ...(filter.type ? { type: filter.type } : {}),
    ...(filter.search
      ? {
          OR: [
            { description: { contains: filter.search, mode: "insensitive" } },
            { incomeSource: { contains: filter.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  return db.transaction.findMany({
    where,
    include: withCreator,
    // Newest first with a unique tie-breaker, so the first TRANSACTION_LIST_LIMIT rows are always
    // the newest ones and match the app's sort (compareTransactions in transactionsSlice).
    orderBy: [{ transactionDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    take: TRANSACTION_LIST_LIMIT,
  });
}

export function findInHousehold(householdId: string, transactionId: string, db: Db = getPrisma()) {
  return db.transaction.findFirst({ where: { id: transactionId, householdId }, include: withCreator });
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

export function findByImportId(householdId: string, importId: string, db: Db = getPrisma()) {
  return db.transaction.findUnique({ where: { householdId_importId: { householdId, importId } }, include: withCreator });
}

export function create(
  householdId: string,
  createdByUserId: string,
  data: TransactionData,
  importId: string | null = null,
  db: Db = getPrisma(),
) {
  return db.transaction.create({
    data: { ...data, householdId, createdByUserId, importId },
    include: withCreator,
  });
}

export function update(transactionId: string, data: TransactionData, db: Db = getPrisma()) {
  return db.transaction.update({ where: { id: transactionId }, data, include: withCreator });
}

export function remove(transactionId: string, db: Db = getPrisma()) {
  return db.transaction.delete({ where: { id: transactionId } });
}

/** Total expenses of one category within a date range, in agorot. Income never counts. */
export async function sumExpenses(
  householdId: string,
  categoryId: string,
  dateRange: { gte: Date; lt: Date },
  db: Db = getPrisma(),
): Promise<number> {
  const result = await db.transaction.aggregate({
    where: { householdId, categoryId, type: "EXPENSE", transactionDate: dateRange },
    _sum: { amountAgorot: true },
  });
  return result._sum.amountAgorot ?? 0;
}


export const TRANSACTION_EXPORT_BATCH_SIZE = 1000;

/** Reads household transactions in batches for a complete export. */
export function listExportBatch(
  householdId: string,
  afterId?: string,
  db: Db = getPrisma(),
) {
  return db.transaction.findMany({
    where: {
      householdId,
      ...(afterId ? { id: { gt: afterId } } : {}),
    },
    include: {
      ...withCreator,
      category: { select: { name: true } },
      subCategory: { select: { name: true } },
      paymentMethod: { select: { name: true } },
    },
    orderBy: { id: "asc" },
    take: TRANSACTION_EXPORT_BATCH_SIZE,
  });
}