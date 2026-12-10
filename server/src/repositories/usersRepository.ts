import type { DocumentSnapshot } from "firebase-admin/firestore";

import { users } from "../db/collections.js";
import { RecordNotFound } from "../db/errors.js";
import { FirestoreCode, fields, firestoreCode, toDate } from "../db/firestore.js";
import { keyedId } from "../db/ids.js";
import type { StoredUser, User, UserRow } from "../db/models.js";

/**
 * Users are keyed by their Firebase uid (the document id is derived from it), so an existing
 * Firebase account always maps to the same Spendo user, and two concurrent first requests cannot
 * create two users.
 */
export const userIdFor = (firebaseUid: string) => keyedId("user", firebaseUid);

export function toUser(doc: DocumentSnapshot): User {
  const d = fields<StoredUser>(doc);
  return {
    id: doc.id,
    firebaseUid: d.firebaseUid,
    email: d.email,
    displayName: d.displayName ?? null,
    budgetAlertsEnabled: d.budgetAlertsEnabled === true,
    createdAt: toDate(d.createdAt),
    updatedAt: toDate(d.updatedAt),
  };
}

export const toUserRow = (u: User): UserRow => ({ id: u.id, email: u.email, displayName: u.displayName });

export async function findOrCreateByFirebaseUid(input: { firebaseUid: string; email: string }): Promise<User> {
  const ref = users().doc(userIdFor(input.firebaseUid));
  const existing = await ref.get();
  if (existing.exists) {
    const user = toUser(existing);
    // Keep the email in sync with Firebase (e.g. after the user changes it there).
    if (user.email !== input.email) {
      const updatedAt = new Date();
      await ref.update({ email: input.email, updatedAt });
      return { ...user, email: input.email, updatedAt };
    }
    return user;
  }
  const now = new Date();
  try {
    await ref.create({
      firebaseUid: input.firebaseUid,
      email: input.email,
      displayName: null,
      budgetAlertsEnabled: false,
      householdId: null,
      memberId: null,
      role: null,
      joinedAt: null,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    // A concurrent first request created it; use that one.
    if (firestoreCode(error) !== FirestoreCode.ALREADY_EXISTS) throw error;
  }
  return toUser(await ref.get());
}

export async function findById(userId: string): Promise<User | null> {
  const doc = await users().doc(userId).get();
  return doc.exists ? toUser(doc) : null;
}

/** Users by id, for showing who created or invited something. Missing ids are left out. */
export async function findRows(userIds: Iterable<string>): Promise<Map<string, UserRow>> {
  const ids = [...new Set(userIds)];
  const result = new Map<string, UserRow>();
  if (ids.length === 0) return result;
  const docs = await users().firestore.getAll(...ids.map((id) => users().doc(id)));
  for (const doc of docs) if (doc.exists) result.set(doc.id, toUserRow(toUser(doc)));
  return result;
}

async function updateUser(userId: string, data: Record<string, unknown>): Promise<User> {
  const ref = users().doc(userId);
  try {
    await ref.update({ ...data, updatedAt: new Date() });
  } catch (error) {
    if (firestoreCode(error) === FirestoreCode.NOT_FOUND) throw new RecordNotFound("User");
    throw error;
  }
  return toUser(await ref.get());
}

export function updateDisplayName(userId: string, displayName: string | null): Promise<User> {
  return updateUser(userId, { displayName });
}

export function updateBudgetAlertsEnabled(userId: string, budgetAlertsEnabled: boolean): Promise<User> {
  return updateUser(userId, { budgetAlertsEnabled });
}
