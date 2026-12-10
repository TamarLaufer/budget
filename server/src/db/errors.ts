/**
 * A unique key is already taken (a name in use, a second membership, a pending invitation).
 * Repositories throw it; services translate it into the API's 409 responses.
 */
export class UniqueViolation extends Error {
  constructor(readonly key: string) {
    super(`Unique key already taken: ${key}`);
    this.name = "UniqueViolation";
  }
}

/** The record to change no longer exists. Reported as 404, like a missing row before. */
export class RecordNotFound extends Error {
  constructor(readonly what: string) {
    super(`${what} was not found`);
    this.name = "RecordNotFound";
  }
}

export function isUniqueViolation(error: unknown): boolean {
  return error instanceof UniqueViolation;
}
