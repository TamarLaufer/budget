import type { DocumentSnapshot, Transaction } from "firebase-admin/firestore";

import { read, users } from "../db/collections.js";
import { fields, toDate, type Tx } from "../db/firestore.js";
import { keyedId } from "../db/ids.js";
import type { HouseholdMember, Role, StoredUser, UserRow } from "../db/models.js";
import { toUser, toUserRow } from "./usersRepository.js";

/**
 * Membership is stored on the user document (householdId, memberId, role, joinedAt). A user can
 * therefore belong to at most one household, and joining is a transaction on that one document:
 * two concurrent creates or accepts for the same user cannot both succeed.
 */

export const memberIdFor = (householdId: string, userId: string) => keyedId("member", householdId, userId);

function toMember(doc: DocumentSnapshot): HouseholdMember | null {
  const d = fields<StoredUser | undefined>(doc);
  if (!d?.householdId || !d.memberId || !d.role) return null;
  return { id: d.memberId, householdId: d.householdId, userId: doc.id, role: d.role, createdAt: toDate(d.joinedAt) };
}

const withUser = (doc: DocumentSnapshot): HouseholdMember & { user: UserRow } => ({
  ...toMember(doc)!,
  user: toUserRow(toUser(doc)),
});

export async function findByUserId(userId: string, tx?: Tx): Promise<HouseholdMember | null> {
  const doc = await read(users().doc(userId), tx);
  return doc.exists ? toMember(doc) : null;
}

export async function listByHousehold(householdId: string): Promise<(HouseholdMember & { user: UserRow })[]> {
  const snapshot = await users().where("householdId", "==", householdId).get();
  return snapshot.docs
    .map(withUser)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
}

export async function findInHousehold(householdId: string, memberId: string) {
  const snapshot = await users().where("memberId", "==", memberId).limit(1).get();
  const doc = snapshot.docs[0];
  return doc && doc.get("householdId") === householdId ? withUser(doc) : null;
}

export async function existsInHouseholdByEmail(householdId: string, email: string): Promise<boolean> {
  const snapshot = await users().where("householdId", "==", householdId).where("email", "==", email).limit(1).get();
  return !snapshot.empty;
}

/**
 * Write step of joining a household. The caller's transaction must first have read the user
 * (findByUserId) and found no membership.
 */
export function join(tx: Transaction, data: { householdId: string; userId: string; role: Role }, now: Date): HouseholdMember {
  const id = memberIdFor(data.householdId, data.userId);
  tx.update(users().doc(data.userId), { householdId: data.householdId, memberId: id, role: data.role, joinedAt: now, updatedAt: now });
  return { id, householdId: data.householdId, userId: data.userId, role: data.role, createdAt: now };
}

export async function updateRole(member: HouseholdMember, role: Role) {
  const ref = users().doc(member.userId);
  await ref.update({ role, updatedAt: new Date() });
  return withUser(await ref.get());
}

export async function remove(member: HouseholdMember): Promise<void> {
  const ref = users().doc(member.userId);
  await ref.firestore.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    // Only if still this membership (not one the user joined since).
    if (doc.get("memberId") !== member.id) return;
    tx.update(ref, { householdId: null, memberId: null, role: null, joinedAt: null, updatedAt: new Date() });
  });
}
