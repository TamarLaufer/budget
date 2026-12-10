import type { DocumentSnapshot } from "firebase-admin/firestore";

import { inHousehold } from "../db/collections.js";
import { RecordNotFound } from "../db/errors.js";
import { FirestoreCode, fields, firestoreCode, getDb, toDate } from "../db/firestore.js";
import { keyedId } from "../db/ids.js";
import type { MonthlyBudget, StoredBudget } from "../db/models.js";

/**
 * One budget per category and month: the document id is derived from (category, year, month),
 * so saving a month's budget twice updates the same document instead of adding a second one.
 */
const budgets = (householdId: string) => inHousehold(householdId, "budgets");
export const budgetIdFor = (categoryId: string, year: number, month: number) => keyedId("budget", categoryId, year, month);

function toBudget(householdId: string, doc: DocumentSnapshot): MonthlyBudget {
  const d = fields<StoredBudget>(doc);
  return {
    id: doc.id,
    householdId,
    categoryId: d.categoryId,
    year: d.year,
    month: d.month,
    amountAgorot: d.amountAgorot,
    createdAt: toDate(d.createdAt),
    updatedAt: toDate(d.updatedAt),
  };
}

const byCreation = (a: MonthlyBudget, b: MonthlyBudget) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
const monthQuery = (householdId: string, year: number, month: number) =>
  budgets(householdId).where("year", "==", year).where("month", "==", month);

export async function listForMonth(householdId: string, year: number, month: number): Promise<MonthlyBudget[]> {
  const snapshot = await monthQuery(householdId, year, month).get();
  return snapshot.docs.map((doc) => toBudget(householdId, doc)).sort(byCreation);
}

export async function findInHousehold(householdId: string, budgetId: string): Promise<MonthlyBudget | null> {
  const doc = await budgets(householdId).doc(budgetId).get();
  return doc.exists ? toBudget(householdId, doc) : null;
}

/** Creates or replaces the budget of one category for one month. Other months are untouched. */
export function upsert(data: { householdId: string; categoryId: string; year: number; month: number; amountAgorot: number }): Promise<MonthlyBudget> {
  const { householdId, categoryId, year, month, amountAgorot } = data;
  const ref = budgets(householdId).doc(budgetIdFor(categoryId, year, month));
  return getDb().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    const now = new Date();
    if (doc.exists) {
      tx.update(ref, { amountAgorot, updatedAt: now });
      return { ...toBudget(householdId, doc), amountAgorot, updatedAt: now };
    }
    const created = { categoryId, year, month, amountAgorot, createdAt: now, updatedAt: now };
    tx.create(ref, created);
    return { id: ref.id, householdId, ...created };
  });
}

export async function updateAmount(householdId: string, budgetId: string, amountAgorot: number): Promise<MonthlyBudget> {
  const ref = budgets(householdId).doc(budgetId);
  try {
    await ref.update({ amountAgorot, updatedAt: new Date() });
  } catch (error) {
    if (firestoreCode(error) === FirestoreCode.NOT_FOUND) throw new RecordNotFound("Budget");
    throw error;
  }
  return toBudget(householdId, await ref.get());
}

export async function remove(householdId: string, budgetId: string): Promise<void> {
  await budgets(householdId).doc(budgetId).delete();
}

export async function findForCategoryMonth(householdId: string, categoryId: string, year: number, month: number): Promise<MonthlyBudget | null> {
  const doc = await budgets(householdId).doc(budgetIdFor(categoryId, year, month)).get();
  return doc.exists ? toBudget(householdId, doc) : null;
}

/**
 * Starts a month from the previous calendar month's budgets, once. Returns how many budgets
 * were copied.
 *
 * One Firestore transaction reads the month's rollover marker, its budgets, the previous month's
 * budgets, the categories and every budget document it would create, then writes. Firestore runs
 * transactions that touch the same documents one after another (a conflicting one is retried
 * and then sees the first one's writes), so two devices opening the month together never copy
 * twice, and a budget saved for the month in the meantime is never overwritten.
 * - Marker present: the month was settled before (copied, or set up by hand); nothing to do.
 * - The month already has budgets (set up by hand): write the marker, copy nothing.
 * - Otherwise copy each active category's amount from the previous month and write the marker.
 * - Nothing to copy: write nothing, so the month stays open to a later rollover and to the
 *   normal budget setup.
 * Only amounts are copied: spending is computed from the month's own transactions, and budget
 * alerts are recorded per month, so neither carries over.
 */
export function initializeMonthFromPrevious(householdId: string, year: number, month: number): Promise<number> {
  const previous = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  const marker = inHousehold(householdId, "budgetRollovers").doc(`${year}-${String(month).padStart(2, "0")}`);
  return getDb().runTransaction(async (tx) => {
    if ((await tx.get(marker)).exists) return 0;

    const now = new Date();
    if (!(await tx.get(monthQuery(householdId, year, month).limit(1))).empty) {
      tx.create(marker, { createdAt: now });
      return 0;
    }

    const [source, categories] = await Promise.all([
      tx.get(monthQuery(householdId, previous.year, previous.month)),
      tx.get(inHousehold(householdId, "categories").where("isActive", "==", true)),
    ]);
    const active = new Set(categories.docs.map((doc) => doc.id));
    const copies = source.docs
      .map((doc) => toBudget(householdId, doc))
      .filter((b) => active.has(b.categoryId))
      .sort(byCreation);
    if (copies.length === 0) return 0;

    const targets = copies.map((b) => budgets(householdId).doc(budgetIdFor(b.categoryId, year, month)));
    if ((await tx.getAll(...targets)).some((doc) => doc.exists)) {
      tx.create(marker, { createdAt: now });
      return 0;
    }

    copies.forEach((b, i) => {
      // A millisecond apart, so they list in the previous month's order.
      const at = new Date(now.getTime() + i);
      tx.create(targets[i]!, { categoryId: b.categoryId, year, month, amountAgorot: b.amountAgorot, createdAt: at, updatedAt: at });
    });
    tx.create(marker, { createdAt: now });
    return copies.length;
  });
}
