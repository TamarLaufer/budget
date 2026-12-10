import { inHousehold } from "../db/collections.js";
import { FirestoreCode, firestoreCode } from "../db/firestore.js";

export interface BudgetAlertKey {
  householdId: string;
  categoryId: string;
  year: number;
  month: number;
}

const alertRef = (key: BudgetAlertKey, threshold: number) =>
  inHousehold(key.householdId, "budgetAlerts").doc(`${key.categoryId}-${key.year}-${key.month}-${threshold}`);

/**
 * Records that `threshold` was reached. Returns true only for the single caller whose create
 * made the document; concurrent or repeated callers get false (the document already exists).
 */
export async function claim(key: BudgetAlertKey, threshold: number): Promise<boolean> {
  try {
    await alertRef(key, threshold).create({ categoryId: key.categoryId, year: key.year, month: key.month, threshold, createdAt: new Date() });
    return true;
  } catch (error) {
    if (firestoreCode(error) === FirestoreCode.ALREADY_EXISTS) return false;
    throw error;
  }
}
