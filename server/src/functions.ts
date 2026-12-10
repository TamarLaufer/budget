import type { Express } from "express";
import { onRequest } from "firebase-functions/v2/https";

/**
 * Cloud Functions entry point: the same Express API (same routes, same contract) served by one
 * HTTPS function named `api`. The app's EXPO_PUBLIC_API_URL is the function's URL; the app adds
 * "/api/..." itself, as before.
 *
 * Tel Aviv (me-west1), next to the users and the Firestore database. Kept small on purpose for a
 * two-person household: at most two instances (a runaway client cannot scale costs up), 256 MiB.
 */
export const FUNCTION_REGION = "me-west1";

/**
 * After the response is sent, Cloud Functions throttles the instance's CPU, so work left running
 * may never finish. Budget alerts are therefore awaited in full before responding (the push
 * request itself times out after 5 seconds).
 */
const ALERT_DEADLINE_MS = 15_000;

let app: Promise<Express> | undefined;

/**
 * Built on the first request. Deploy-time discovery only loads this file, so it stays fast (the
 * API's modules take seconds to load) and needs no runtime configuration.
 */
async function buildApp(): Promise<Express> {
  const [{ createApp }, { loadConfig }, { createFirebaseTokenVerifier }, { createLogger }, { createExpoPushSender }] = await Promise.all([
    import("./app.js"),
    import("./config/env.js"),
    import("./config/firebase.js"),
    import("./config/logger.js"),
    import("./services/push/expoPushSender.js"),
  ]);
  // PORT belongs to the Functions runtime (the function does not listen itself). Behind Google's
  // front end, trust its one X-Forwarded-For hop for per-IP rate limiting.
  const env = { ...process.env };
  delete env.PORT;
  const config = loadConfig({ NODE_ENV: "production", TRUST_PROXY: "1", ...env });
  return createApp({
    config,
    logger: createLogger(config.logLevel),
    tokenVerifier: createFirebaseTokenVerifier(config.firebase),
    pushSender: createExpoPushSender({ accessToken: config.push.expoAccessToken }),
    alertDeadlineMs: ALERT_DEADLINE_MS,
  });
}

export const api = onRequest(
  {
    region: FUNCTION_REGION,
    memory: "256MiB",
    timeoutSeconds: 60,
    concurrency: 80,
    minInstances: 0,
    maxInstances: 2,
    invoker: "public",
  },
  async (req, res) => {
    // A failed start is not cached, so the next request tries again.
    app ??= buildApp().catch((error: unknown) => {
      app = undefined;
      throw error;
    });
    (await app)(req, res);
  },
);
