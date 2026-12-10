import { z } from "zod";

const booleanFromString = z
  .enum(["true", "false", "1", "0"])
  .transform((value) => value === "true" || value === "1");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

  /**
   * Firebase project whose ID tokens are accepted and whose Firestore holds the data. Required
   * outside tests; on Cloud Functions it defaults to the project the function runs in.
   */
  FIREBASE_PROJECT_ID: z.string().min(1).optional(),
  GCLOUD_PROJECT: z.string().min(1).optional(),
  /**
   * Base64 of a service-account JSON. Only needed for revocation checks; ID-token signature
   * verification itself uses Google's public keys. Alternatively set GOOGLE_APPLICATION_CREDENTIALS.
   */
  FIREBASE_SERVICE_ACCOUNT_BASE64: z.string().min(1).optional(),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().min(1).optional(),
  /** Reject tokens of users whose sessions were revoked/disabled. Costs one Firebase call per request. */
  FIREBASE_CHECK_REVOKED: booleanFromString.default(true),

  /** Expo access token; needed only if "enhanced push security" is enabled for the EAS project. */
  EXPO_ACCESS_TOKEN: z.string().min(1).optional(),

  /** Comma-separated browser origins allowed by CORS. The mobile app does not need CORS. */
  CORS_ORIGINS: z.string().default(""),
  /** Number of reverse-proxy hops to trust for the client IP (rate limiting). 0 = none. */
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(600),
});

type Env = z.infer<typeof envSchema>;

export interface AppConfig {
  nodeEnv: Env["NODE_ENV"];
  port: number;
  logLevel: Env["LOG_LEVEL"];
  firebase: {
    projectId: string | undefined;
    serviceAccountBase64: string | undefined;
    checkRevoked: boolean;
  };
  push: { expoAccessToken: string | undefined };
  corsOrigins: string[];
  trustProxy: number;
  rateLimit: { windowMs: number; max: number };
}

/** Parses and validates environment variables. Throws with a readable message on misconfiguration. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const e = result.data;

  const projectId = e.FIREBASE_PROJECT_ID ?? e.GCLOUD_PROJECT;
  if (e.NODE_ENV === "production" && !projectId) {
    throw new Error("Invalid environment configuration:\n  FIREBASE_PROJECT_ID: required in production");
  }

  return {
    nodeEnv: e.NODE_ENV,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    firebase: {
      projectId,
      serviceAccountBase64: e.FIREBASE_SERVICE_ACCOUNT_BASE64,
      checkRevoked: e.FIREBASE_CHECK_REVOKED,
    },
    push: { expoAccessToken: e.EXPO_ACCESS_TOKEN },
    corsOrigins: e.CORS_ORIGINS.split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
    trustProxy: e.TRUST_PROXY,
    rateLimit: { windowMs: e.RATE_LIMIT_WINDOW_MS, max: e.RATE_LIMIT_MAX },
  };
}
