import { pushDevices, users } from "../db/collections.js";
import { fields, getDb } from "../db/firestore.js";
import { keyedId } from "../db/ids.js";

/** One document per Expo push token (the id is derived from the token), so a token is unique. */
const deviceRef = (expoPushToken: string) => pushDevices().doc(keyedId("push", expoPushToken));

/**
 * Registers a device for `userId`. If another account registered the token before (same phone,
 * different sign-in), it moves to this user so the previous account stops receiving.
 */
export async function upsert(data: { userId: string; expoPushToken: string; platform: string }): Promise<void> {
  await deviceRef(data.expoPushToken).set({ ...data, updatedAt: new Date() }, { merge: true });
}

/** Removes the token only if it belongs to `userId`. */
export async function removeForUser(userId: string, expoPushToken: string): Promise<void> {
  const ref = deviceRef(expoPushToken);
  await getDb().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    if (doc.exists && doc.get("userId") === userId) tx.delete(ref);
  });
}

export async function removeTokens(expoPushTokens: string[]): Promise<void> {
  const batch = getDb().batch();
  for (const token of expoPushTokens) batch.delete(deviceRef(token));
  await batch.commit();
}

/** Firestore's limit on values in one `in` filter. */
const IN_LIMIT = 30;

/**
 * Devices of the household's *current* members who opted in to budget alerts. Membership is
 * checked at send time, so a user who left the household receives nothing more from it.
 */
export async function listBudgetAlertRecipients(householdId: string): Promise<{ expoPushToken: string }[]> {
  const members = await users().where("householdId", "==", householdId).where("budgetAlertsEnabled", "==", true).get();
  const ids = members.docs.map((doc) => doc.id);
  const result: { expoPushToken: string }[] = [];
  for (let i = 0; i < ids.length; i += IN_LIMIT) {
    const devices = await pushDevices().where("userId", "in", ids.slice(i, i + IN_LIMIT)).get();
    for (const doc of devices.docs) result.push({ expoPushToken: fields<{ expoPushToken: string }>(doc).expoPushToken });
  }
  return result;
}
