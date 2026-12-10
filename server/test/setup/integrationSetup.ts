import { afterAll, beforeEach } from "vitest";

import { assertSafeTestProject } from "./globalSetup.js";

const { host, projectId } = assertSafeTestProject();
// Must be set before any module calls getDb().
process.env.GCLOUD_PROJECT = projectId;

const { closeDb } = await import("../../src/db/firestore.js");

/** Every test starts from an empty database (the emulator's reset endpoint). */
beforeEach(async () => {
  const response = await fetch(`http://${host}/emulator/v1/projects/${projectId}/databases/(default)/documents`, { method: "DELETE" });
  if (!response.ok) throw new Error(`Could not clear the Firestore emulator: ${response.status}`);
});

afterAll(async () => {
  await closeDb();
});
