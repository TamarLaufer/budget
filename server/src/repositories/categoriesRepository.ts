import { FieldValue, type DocumentSnapshot, type Transaction } from "firebase-admin/firestore";

import { checkNameFree, inHousehold, nameClaim, read } from "../db/collections.js";
import { RecordNotFound } from "../db/errors.js";
import { fields, getDb, toDate, type Tx } from "../db/firestore.js";
import { newId } from "../db/ids.js";
import type { Category, StoredCategory } from "../db/models.js";

const categories = (householdId: string) => inHousehold(householdId, "categories");
const claim = (householdId: string, name: string) => nameClaim(householdId, "category", householdId, name);

function toCategory(householdId: string, doc: DocumentSnapshot): Category {
  const d = fields<StoredCategory>(doc);
  return {
    id: doc.id,
    householdId,
    name: d.name,
    isActive: d.isActive,
    selectionCount: d.selectionCount ?? 0,
    createdAt: toDate(d.createdAt),
    updatedAt: toDate(d.updatedAt),
  };
}

const byCreation = (a: { createdAt: Date; id: string }, b: { createdAt: Date; id: string }) =>
  a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);

export async function list(householdId: string, includeInactive: boolean, tx?: Tx): Promise<Category[]> {
  const snapshot = await (tx ? tx.get(categories(householdId)) : categories(householdId).get());
  return snapshot.docs
    .map((doc) => toCategory(householdId, doc))
    .filter((c) => includeInactive || c.isActive)
    .sort(byCreation);
}

export async function findInHousehold(householdId: string, categoryId: string, tx?: Tx): Promise<Category | null> {
  const doc = await read(categories(householdId).doc(categoryId), tx);
  return doc.exists ? toCategory(householdId, doc) : null;
}

/** Throws UniqueViolation when the name is taken in this household. */
export function create(householdId: string, name: string): Promise<Category> {
  return getDb().runTransaction(async (tx) => {
    const ref = categories(householdId).doc(newId());
    await checkNameFree(tx, claim(householdId, name), ref.id);
    const now = new Date();
    const data = { name, isActive: true, selectionCount: 0, createdAt: now, updatedAt: now };
    tx.create(ref, data);
    tx.create(claim(householdId, name), { ownerId: ref.id });
    return { id: ref.id, householdId, ...data };
  });
}

/** Write step for a brand-new household, whose names cannot be taken yet. */
export function createMany(tx: Transaction, householdId: string, names: readonly string[], now: Date): void {
  names.forEach((name, i) => {
    const ref = categories(householdId).doc(newId());
    // Spaced a millisecond apart so they list in the given order.
    const at = new Date(now.getTime() + i);
    tx.create(ref, { name, isActive: true, selectionCount: 0, createdAt: at, updatedAt: at });
    tx.create(claim(householdId, name), { ownerId: ref.id });
  });
}

/** Renames and/or (de)activates. Throws UniqueViolation when the new name is taken. */
export function update(householdId: string, categoryId: string, data: { name?: string; isActive?: boolean }): Promise<Category> {
  return getDb().runTransaction(async (tx) => {
    const ref = categories(householdId).doc(categoryId);
    const doc = await tx.get(ref);
    if (!doc.exists) throw new RecordNotFound("Category");
    const current = toCategory(householdId, doc);
    const renamed = data.name !== undefined && data.name !== current.name;
    if (renamed) await checkNameFree(tx, claim(householdId, data.name!), categoryId);

    const updatedAt = new Date();
    const patch = { ...data, updatedAt };
    tx.update(ref, patch);
    if (renamed) {
      tx.delete(claim(householdId, current.name));
      tx.set(claim(householdId, data.name!), { ownerId: categoryId });
    }
    return { ...current, ...patch };
  });
}

/** Counts a selection of an active category; null if it is missing or inactive. */
export function incrementSelectionCount(householdId: string, categoryId: string): Promise<Category | null> {
  return getDb().runTransaction(async (tx) => {
    const ref = categories(householdId).doc(categoryId);
    const doc = await tx.get(ref);
    if (!doc.exists) return null;
    const category = toCategory(householdId, doc);
    if (!category.isActive) return null;
    tx.update(ref, { selectionCount: FieldValue.increment(1) });
    return { ...category, selectionCount: category.selectionCount + 1 };
  });
}
