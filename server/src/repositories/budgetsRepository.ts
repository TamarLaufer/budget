import { getPrisma, type Db } from "../db/prisma.js";

export function listForMonth(householdId: string, year: number, month: number, db: Db = getPrisma()) {
  return db.monthlyBudget.findMany({
    where: { householdId, year, month },
    orderBy: { createdAt: "asc" },
  });
}

export function findInHousehold(householdId: string, budgetId: string, db: Db = getPrisma()) {
  return db.monthlyBudget.findFirst({ where: { id: budgetId, householdId } });
}

/** Creates or replaces the budget of one category for one month. Other months are untouched. */
export function upsert(
  data: { householdId: string; categoryId: string; year: number; month: number; amountAgorot: number },
  db: Db = getPrisma(),
) {
  const { householdId, categoryId, year, month, amountAgorot } = data;
  return db.monthlyBudget.upsert({
    where: { householdId_categoryId_year_month: { householdId, categoryId, year, month } },
    create: data,
    update: { amountAgorot },
  });
}

export function updateAmount(budgetId: string, amountAgorot: number, db: Db = getPrisma()) {
  return db.monthlyBudget.update({ where: { id: budgetId }, data: { amountAgorot } });
}

export function remove(budgetId: string, db: Db = getPrisma()) {
  return db.monthlyBudget.delete({ where: { id: budgetId } });
}

export function findForCategoryMonth(
  householdId: string,
  categoryId: string,
  year: number,
  month: number,
  db: Db = getPrisma(),
) {
  return db.monthlyBudget.findUnique({
    where: { householdId_categoryId_year_month: { householdId, categoryId, year, month } },
  });
}

/**
 * Starts a month from the previous calendar month's budgets, once. Returns how many budgets
 * were copied.
 *
 * In one transaction: claim the month by inserting its BudgetRollover row. A concurrent request
 * for the same month blocks on that row's primary key until the first one commits, then finds it
 * claimed and copies nothing, so two devices opening the month together never copy twice.
 * - The month already has budgets (set up by hand): keep the claim, copy nothing.
 * - Otherwise copy each active category's amount from the previous month; ON CONFLICT keeps any
 *   budget saved for the month in the meantime.
 * - Nothing to copy: release the claim, so the month stays open to a later rollover and to the
 *   normal budget setup.
 * Only amounts are copied: spending is computed from the month's own transactions, and budget
 * alerts are recorded per month, so neither carries over.
 */
export async function initializeMonthFromPrevious(householdId: string, year: number, month: number): Promise<number> {
  const previous = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  return getPrisma().$transaction(async (tx) => {
    const claimed = await tx.$executeRaw`
      INSERT INTO "BudgetRollover" ("householdId", "year", "month")
      VALUES (${householdId}::uuid, ${year}, ${month})
      ON CONFLICT DO NOTHING`;
    if (claimed === 0) return 0;

    const existing = await tx.monthlyBudget.count({ where: { householdId, year, month } });
    if (existing > 0) return 0;

    const copied = await tx.$executeRaw`
      INSERT INTO "MonthlyBudget" ("id", "householdId", "categoryId", "year", "month", "amountAgorot", "createdAt", "updatedAt")
      SELECT gen_random_uuid(), b."householdId", b."categoryId", ${year}, ${month}, b."amountAgorot", now(), now()
        FROM "MonthlyBudget" b
        JOIN "Category" c ON c."id" = b."categoryId" AND c."isActive"
       WHERE b."householdId" = ${householdId}::uuid AND b."year" = ${previous.year} AND b."month" = ${previous.month}
       ORDER BY b."createdAt"
      ON CONFLICT ("householdId", "categoryId", "year", "month") DO NOTHING`;
    if (copied === 0) {
      await tx.budgetRollover.delete({ where: { householdId_year_month: { householdId, year, month } } });
    }
    return copied;
  });
}
