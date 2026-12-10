/**
 * Integration tests run against the Firestore emulator only (`npm run test:integration` starts
 * one with `firebase emulators:exec`; it needs Java 21 or later).
 *
 * Safety: refuses to run unless FIRESTORE_EMULATOR_HOST is set and the project id starts with
 * "demo-", a prefix the emulators reserve for projects that have no real Firebase counterpart.
 * Tests clear the whole database between cases, so they must never reach a real project.
 */
export function assertSafeTestProject(env: NodeJS.ProcessEnv = process.env): { host: string; projectId: string } {
  const host = env.FIRESTORE_EMULATOR_HOST;
  if (!host) {
    throw new Error("Refusing to run integration tests: FIRESTORE_EMULATOR_HOST is not set. Use `npm run test:integration`.");
  }
  const projectId = env.GCLOUD_PROJECT ?? "demo-spendo-test";
  if (!projectId.startsWith("demo-")) {
    throw new Error(`Refusing to run integration tests against project "${projectId}": its id must start with "demo-".`);
  }
  return { host, projectId };
}

export default function setup() {
  assertSafeTestProject();
}
