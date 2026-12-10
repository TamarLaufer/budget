import { createApp } from "./app.js";
import { loadConfig } from "./config/env.js";
import { createFirebaseTokenVerifier } from "./config/firebase.js";
import { createLogger } from "./config/logger.js";
import { closeDb } from "./db/firestore.js";
import { createExpoPushSender } from "./services/push/expoPushSender.js";

const config = loadConfig();
const logger = createLogger(config.logLevel);

// Local development runs against the Firestore emulator only: without it, this process would
// read and write the real Firestore of FIREBASE_PROJECT_ID. (Cloud Functions use functions.ts.)
if (config.nodeEnv !== "production" && !process.env.FIRESTORE_EMULATOR_HOST) {
  logger.fatal("FIRESTORE_EMULATOR_HOST is not set; start `npm run dev:firestore` and set it (see README). Refusing to use a real Firestore outside production.");
  process.exit(1);
}

const app = createApp({
  config,
  logger,
  tokenVerifier: createFirebaseTokenVerifier(config.firebase),
  pushSender: createExpoPushSender({ accessToken: config.push.expoAccessToken }),
});

const server = app.listen(config.port, () => {
  logger.info({ port: config.port, env: config.nodeEnv }, "Budget API listening");
});

function shutdown(signal: string) {
  logger.info({ signal }, "Shutting down");
  server.close(() => {
    void closeDb().finally(() => process.exit(0));
  });
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
