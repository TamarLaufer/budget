import type { DocumentSnapshot, Transaction } from "firebase-admin/firestore";

import { households } from "../db/collections.js";
import { RecordNotFound } from "../db/errors.js";
import { FirestoreCode, fields, firestoreCode, toDate } from "../db/firestore.js";
import { newId } from "../db/ids.js";
import type { Household, StoredHousehold } from "../db/models.js";

function toHousehold(doc: DocumentSnapshot): Household {
  const d = fields<StoredHousehold>(doc);
  return { id: doc.id, name: d.name, createdByUserId: d.createdByUserId, createdAt: toDate(d.createdAt), updatedAt: toDate(d.updatedAt) };
}

/** Write step inside the caller's transaction. */
export function create(tx: Transaction, data: { name: string; createdByUserId: string }, now: Date): Household {
  const ref = households().doc(newId());
  const household = { ...data, createdAt: now, updatedAt: now };
  tx.create(ref, household);
  return { id: ref.id, ...household };
}

export async function findById(householdId: string): Promise<Household | null> {
  const doc = await households().doc(householdId).get();
  return doc.exists ? toHousehold(doc) : null;
}

export async function rename(householdId: string, name: string): Promise<Household> {
  const ref = households().doc(householdId);
  try {
    await ref.update({ name, updatedAt: new Date() });
  } catch (error) {
    if (firestoreCode(error) === FirestoreCode.NOT_FOUND) throw new RecordNotFound("Household");
    throw error;
  }
  return toHousehold(await ref.get());
}
