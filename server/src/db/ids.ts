import { createHash, randomUUID } from "node:crypto";

/**
 * Document ids are UUIDs, as the API has always returned (request validation requires them).
 *
 * - `newId()`: a random id for a new record.
 * - `keyedId(...)`: the same UUID for the same key, every time. Used where a record must be unique
 *   for a key (a user per Firebase uid, a budget per category and month, an imported transaction
 *   per import id): creating the document is then the uniqueness check, inside a transaction.
 *   It is a version 8 ("custom") UUID built from SHA-256 of the key parts.
 */
export function newId(): string {
  return randomUUID();
}

export function keyedId(kind: string, ...parts: (string | number)[]): string {
  const hex = createHash("sha256")
    .update(JSON.stringify([kind, ...parts.map(String)]))
    .digest("hex");
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
