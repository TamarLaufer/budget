import type { DocumentReference, DocumentSnapshot, Query, QuerySnapshot } from "firebase-admin/firestore";

import { UniqueViolation } from "./errors.js";
import { getDb, type Tx } from "./firestore.js";
import { keyedId } from "./ids.js";

export const users = () => getDb().collection("users");
export const households = () => getDb().collection("households");
export const invitations = () => getDb().collection("invitations");
export const pushDevices = () => getDb().collection("pushDevices");

export type HouseholdCollection =
  | "categories"
  | "subCategories"
  | "paymentMethods"
  | "names"
  | "budgets"
  | "budgetRollovers"
  | "budgetAlerts"
  | "transactions"
  | "pendingInvitations";

export const inHousehold = (householdId: string, collection: HouseholdCollection) =>
  households().doc(householdId).collection(collection);

/** Reads through the transaction when there is one, so the read is part of it. */
export function read(ref: DocumentReference, tx: Tx): Promise<DocumentSnapshot> {
  return tx ? tx.get(ref) : ref.get();
}

export function readQuery(query: Query, tx: Tx): Promise<QuerySnapshot> {
  return tx ? tx.get(query) : query.get();
}

/**
 * Unique names: a category or payment method name per household, a subcategory name per
 * category. Each name in use has a claim document whose id is derived from the name; creating or
 * renaming checks and writes the claim in the same transaction as the record.
 */
export type NameKind = "category" | "paymentMethod" | "subCategory";

export function nameClaim(householdId: string, kind: NameKind, scope: string, name: string) {
  return inHousehold(householdId, "names").doc(keyedId(kind, scope, name));
}

/** Read step: throws UniqueViolation when `name` is held by a record other than `ownerId`. */
export async function checkNameFree(tx: NonNullable<Tx>, claim: DocumentReference, ownerId: string): Promise<void> {
  const snapshot = await tx.get(claim);
  if (snapshot.exists && snapshot.get("ownerId") !== ownerId) throw new UniqueViolation(claim.path);
}
