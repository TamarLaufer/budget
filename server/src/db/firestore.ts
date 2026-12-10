import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp, type Firestore, type Transaction } from "firebase-admin/firestore";

/**
 * Firestore is the source of truth for all household and financial data; Firebase Authentication
 * provides identity. Only this API reads or writes the data (through the Admin SDK); the security
 * rules deny every direct client access.
 *
 * Money is integer agorot (₪87.90 = 8790): the Admin SDK stores safe JavaScript integers as
 * Firestore integers, and every sum is computed with integer arithmetic.
 */

let client: Firestore | undefined;

/**
 * The process-wide Firestore client. Uses the Firebase app already set up for token
 * verification if there is one; otherwise the default credentials (Cloud Functions) or, with
 * FIRESTORE_EMULATOR_HOST set, the local emulator.
 */
export function getDb(): Firestore {
  if (!client) {
    const app = getApps()[0] ?? initializeApp(process.env.GCLOUD_PROJECT ? { projectId: process.env.GCLOUD_PROJECT } : undefined);
    client = getFirestore(app);
  }
  return client;
}

/** For tests and graceful shutdown. */
export async function closeDb(): Promise<void> {
  if (client) {
    await client.terminate();
    client = undefined;
  }
}

/** A Firestore transaction, or none: repositories take it so services can group writes atomically. */
export type Tx = Transaction | undefined;

export function toDate(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  throw new Error("Expected a Firestore timestamp");
}

/** gRPC status codes Firestore reports. */
export const FirestoreCode = { NOT_FOUND: 5, ALREADY_EXISTS: 6 } as const;

export function firestoreCode(error: unknown): number | undefined {
  if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "number") {
    return error.code;
  }
  return undefined;
}

/** A document's fields as their stored type (see the Stored* types in models.ts). */
export function fields<T>(doc: { data(): unknown }): T {
  return doc.data() as T;
}
