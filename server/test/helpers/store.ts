import { Timestamp, type DocumentData } from "firebase-admin/firestore";

import { getDb } from "../../src/db/firestore.js";

/**
 * Direct reads and writes of the emulator's documents, for assertions the API does not expose
 * (counts, stored types) and for arranging states it cannot reach (an expired invitation).
 * `collection` is a collection name at any depth, e.g. "transactions" for every household's.
 */
export type StoredRow = DocumentData & { id: string; path: string };

const plain = (data: DocumentData): DocumentData =>
  Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v instanceof Timestamp ? v.toDate() : v]));

export async function rows(collection: string, where: (row: StoredRow) => boolean = () => true): Promise<StoredRow[]> {
  const snapshot = await getDb().collectionGroup(collection).get();
  return snapshot.docs
    .map((doc) => ({ ...plain(doc.data()), id: doc.id, path: doc.ref.path }))
    .filter(where)
    .sort((a, b) => a.path.localeCompare(b.path));
}

export async function count(collection: string, where?: (row: StoredRow) => boolean): Promise<number> {
  return (await rows(collection, where)).length;
}

export async function row(collection: string, id: string): Promise<StoredRow> {
  const found = (await rows(collection, (r) => r.id === id))[0];
  if (!found) throw new Error(`No ${collection} document ${id}`);
  return found;
}

export async function update(collection: string, id: string, data: DocumentData): Promise<void> {
  await getDb().doc((await row(collection, id)).path).update(data);
}

/** The household a household-scoped document belongs to. */
export const householdOf = (r: StoredRow) => r.path.split("/")[1]!;

/** Users who are currently members of a household. */
export const members = (where: (row: StoredRow) => boolean = () => true) => rows("users", (u) => Boolean(u.householdId) && where(u));
