import type { DocumentSnapshot, Transaction } from "firebase-admin/firestore";

import { households, inHousehold, invitations, read } from "../db/collections.js";
import { UniqueViolation } from "../db/errors.js";
import { fields, getDb, toDate, type Tx } from "../db/firestore.js";
import { keyedId, newId } from "../db/ids.js";
import type { Invitation, InvitationStatus, Role, StoredInvitation, UserRow } from "../db/models.js";
import { findRows } from "./usersRepository.js";

/**
 * invitations/{id}: top-level, because a recipient lists the invitations addressed to their email
 * across households. At most one invitation per household and email is pending at a time:
 * households/{id}/pendingInvitations/{keyedId(email)} points at it, and creating an invitation
 * checks and moves that pointer in one transaction.
 */
const pendingPointer = (householdId: string, email: string) => inHousehold(householdId, "pendingInvitations").doc(keyedId("email", email));

function toInvitation(doc: DocumentSnapshot): Invitation {
  const d = fields<StoredInvitation>(doc);
  return {
    id: doc.id,
    householdId: d.householdId,
    email: d.email,
    role: d.role,
    invitedByUserId: d.invitedByUserId,
    status: d.status,
    expiresAt: toDate(d.expiresAt),
    createdAt: toDate(d.createdAt),
    updatedAt: toDate(d.updatedAt),
  };
}

const unknownUser = (id: string): UserRow => ({ id, email: "", displayName: null });

async function withInviter(rows: Invitation[]): Promise<(Invitation & { invitedBy: UserRow })[]> {
  const inviters = await findRows(rows.map((i) => i.invitedByUserId));
  return rows.map((i) => ({ ...i, invitedBy: inviters.get(i.invitedByUserId) ?? unknownUser(i.invitedByUserId) }));
}

const newestFirst = (a: Invitation, b: Invitation) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id);

/**
 * Creates a PENDING invitation. A previous pending invitation to the same email that has expired
 * is marked EXPIRED first; one that is still valid makes this throw UniqueViolation.
 */
export async function create(data: { householdId: string; email: string; role: Role; invitedByUserId: string; expiresAt: Date }, now: Date) {
  const pointer = pendingPointer(data.householdId, data.email);
  const invitation = await getDb().runTransaction(async (tx) => {
    const current = await tx.get(pointer);
    const previousId = current.exists ? (current.get("invitationId") as string) : null;
    const previous = previousId ? await tx.get(invitations().doc(previousId)) : null;
    if (previous?.exists && previous.get("status") === "PENDING") {
      if (toDate(previous.get("expiresAt")) > now) throw new UniqueViolation(pointer.path);
      tx.update(previous.ref, { status: "EXPIRED", updatedAt: now });
    }
    const ref = invitations().doc(newId());
    const record = { ...data, status: "PENDING" as const, createdAt: now, updatedAt: now };
    tx.create(ref, record);
    tx.set(pointer, { invitationId: ref.id });
    return { id: ref.id, ...record };
  });
  return (await withInviter([invitation]))[0]!;
}

const HOUSEHOLD_LIST_LIMIT = 50;

export async function listForHousehold(householdId: string) {
  const snapshot = await invitations().where("householdId", "==", householdId).get();
  return withInviter(snapshot.docs.map(toInvitation).sort(newestFirst).slice(0, HOUSEHOLD_LIST_LIMIT));
}

export async function findInHousehold(householdId: string, invitationId: string): Promise<Invitation | null> {
  const doc = await invitations().doc(invitationId).get();
  return doc.exists && doc.get("householdId") === householdId ? toInvitation(doc) : null;
}

/** Pending, unexpired invitations addressed to `email`, with the household's name. */
export async function listPendingForEmail(email: string, now: Date) {
  const snapshot = await invitations().where("email", "==", email).where("status", "==", "PENDING").get();
  const pending = snapshot.docs
    .map(toInvitation)
    .filter((i) => i.expiresAt > now)
    .sort(newestFirst);
  const householdDocs = pending.length ? await getDb().getAll(...new Set(pending.map((i) => households().doc(i.householdId)))) : [];
  const householdNames = new Map(householdDocs.map((doc) => [doc.id, (doc.get("name") as string | undefined) ?? ""]));
  return (await withInviter(pending)).map((i) => ({ ...i, household: { name: householdNames.get(i.householdId) ?? "" } }));
}

/** An invitation is only visible to the recipient it is addressed to. */
export async function findForRecipient(invitationId: string, email: string, tx?: Tx): Promise<Invitation | null> {
  const doc = await read(invitations().doc(invitationId), tx);
  return doc.exists && doc.get("email") === email ? toInvitation(doc) : null;
}

/** Write step inside the caller's transaction, after it read the invitation as PENDING. */
export function setStatus(tx: Transaction, invitationId: string, status: InvitationStatus): void {
  tx.update(invitations().doc(invitationId), { status, updatedAt: new Date() });
}

/**
 * Moves a PENDING invitation to `status`. Returns false if it was no longer pending, which makes
 * concurrent accept/decline/revoke of the same invitation safe: only one can win.
 */
export function transitionFromPending(invitationId: string, status: InvitationStatus): Promise<boolean> {
  const ref = invitations().doc(invitationId);
  return getDb().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (!doc.exists || doc.get("status") !== "PENDING") return false;
    setStatus(tx, invitationId, status);
    return true;
  });
}
