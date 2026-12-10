import type { DocumentSnapshot } from "firebase-admin/firestore";

import { checkNameFree, inHousehold, nameClaim } from "../db/collections.js";
import { RecordNotFound } from "../db/errors.js";
import { fields, getDb, toDate } from "../db/firestore.js";
import { newId } from "../db/ids.js";
import type { PaymentMethod, StoredPaymentMethod } from "../db/models.js";

const methods = (householdId: string) => inHousehold(householdId, "paymentMethods");
const claim = (householdId: string, name: string) => nameClaim(householdId, "paymentMethod", householdId, name);

function toPaymentMethod(householdId: string, doc: DocumentSnapshot): PaymentMethod {
  const d = fields<StoredPaymentMethod>(doc);
  return { id: doc.id, householdId, name: d.name, isActive: d.isActive, createdAt: toDate(d.createdAt), updatedAt: toDate(d.updatedAt) };
}

export async function list(householdId: string, includeInactive: boolean): Promise<PaymentMethod[]> {
  const snapshot = await methods(householdId).get();
  return snapshot.docs
    .map((doc) => toPaymentMethod(householdId, doc))
    .filter((m) => includeInactive || m.isActive)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
}

export async function findInHousehold(householdId: string, paymentMethodId: string): Promise<PaymentMethod | null> {
  const doc = await methods(householdId).doc(paymentMethodId).get();
  return doc.exists ? toPaymentMethod(householdId, doc) : null;
}

/** Throws UniqueViolation when the name is taken in this household. */
export function create(householdId: string, name: string): Promise<PaymentMethod> {
  return getDb().runTransaction(async (tx) => {
    const ref = methods(householdId).doc(newId());
    await checkNameFree(tx, claim(householdId, name), ref.id);
    const now = new Date();
    const data = { name, isActive: true, createdAt: now, updatedAt: now };
    tx.create(ref, data);
    tx.create(claim(householdId, name), { ownerId: ref.id });
    return { id: ref.id, householdId, ...data };
  });
}

export function update(householdId: string, paymentMethodId: string, data: { name?: string; isActive?: boolean }): Promise<PaymentMethod> {
  return getDb().runTransaction(async (tx) => {
    const ref = methods(householdId).doc(paymentMethodId);
    const doc = await tx.get(ref);
    if (!doc.exists) throw new RecordNotFound("Payment method");
    const current = toPaymentMethod(householdId, doc);
    const renamed = data.name !== undefined && data.name !== current.name;
    if (renamed) await checkNameFree(tx, claim(householdId, data.name!), paymentMethodId);

    const patch = { ...data, updatedAt: new Date() };
    tx.update(ref, patch);
    if (renamed) {
      tx.delete(claim(householdId, current.name));
      tx.set(claim(householdId, data.name!), { ownerId: paymentMethodId });
    }
    return { ...current, ...patch };
  });
}
