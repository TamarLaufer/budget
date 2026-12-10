import type { DocumentSnapshot } from "firebase-admin/firestore";

import { checkNameFree, inHousehold, nameClaim } from "../db/collections.js";
import { RecordNotFound } from "../db/errors.js";
import { fields, getDb, toDate } from "../db/firestore.js";
import { newId } from "../db/ids.js";
import type { StoredSubCategory, SubCategory } from "../db/models.js";

/** Subcategories live in the household, so one from another household is simply not found. */
const subCategories = (householdId: string) => inHousehold(householdId, "subCategories");
/** Names are unique within the parent category, across active and inactive subcategories. */
const claim = (householdId: string, categoryId: string, name: string) => nameClaim(householdId, "subCategory", categoryId, name);

function toSubCategory(doc: DocumentSnapshot): SubCategory {
  const d = fields<StoredSubCategory>(doc);
  return { id: doc.id, categoryId: d.categoryId, name: d.name, isActive: d.isActive, createdAt: toDate(d.createdAt) };
}

export async function findInHousehold(householdId: string, subCategoryId: string): Promise<SubCategory | null> {
  const doc = await subCategories(householdId).doc(subCategoryId).get();
  return doc.exists ? toSubCategory(doc) : null;
}

const byName = (a: SubCategory, b: SubCategory) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id.localeCompare(b.id));

export async function list(householdId: string, categoryId: string, includeInactive: boolean): Promise<SubCategory[]> {
  const snapshot = await subCategories(householdId).where("categoryId", "==", categoryId).get();
  return snapshot.docs
    .map(toSubCategory)
    .filter((s) => includeInactive || s.isActive)
    .sort(byName);
}

/** The caller has checked the category belongs to the household. Throws UniqueViolation when the name is taken. */
export function create(householdId: string, categoryId: string, name: string): Promise<SubCategory> {
  return getDb().runTransaction(async (tx) => {
    const ref = subCategories(householdId).doc(newId());
    await checkNameFree(tx, claim(householdId, categoryId, name), ref.id);
    const data = { categoryId, name, isActive: true, createdAt: new Date() };
    tx.create(ref, data);
    tx.create(claim(householdId, categoryId, name), { ownerId: ref.id });
    return { id: ref.id, ...data };
  });
}

export function update(householdId: string, subCategoryId: string, data: { name?: string; isActive?: boolean }): Promise<SubCategory> {
  return getDb().runTransaction(async (tx) => {
    const ref = subCategories(householdId).doc(subCategoryId);
    const doc = await tx.get(ref);
    if (!doc.exists) throw new RecordNotFound("Subcategory");
    const current = toSubCategory(doc);
    const renamed = data.name !== undefined && data.name !== current.name;
    if (renamed) await checkNameFree(tx, claim(householdId, current.categoryId, data.name!), subCategoryId);

    tx.update(ref, data);
    if (renamed) {
      tx.delete(claim(householdId, current.categoryId, current.name));
      tx.set(claim(householdId, current.categoryId, data.name!), { ownerId: subCategoryId });
    }
    return { ...current, ...data };
  });
}
