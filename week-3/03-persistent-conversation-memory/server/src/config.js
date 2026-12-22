import * as z from "zod";
import { ConfigError } from "./core/errors.js";

// Treat empty strings in .env as "not set" so defaults apply.
const optional = (schema) => z.preprocess((v) => (v === "" ? undefined : v), schema);
const PLACEHOLDER = /^(your[_-]|<|changeme|xxx)/i;

const envSchema = z.object({
  GEMINI_API_KEY: z
    .string({ error: "GEMINI_API_KEY is required" })
    .trim()
    .min(1, "GEMINI_API_KEY is required")
    .refine((v) => !PLACEHOLDER.test(v), "GEMINI_API_KEY still has the placeholder value from .env.example"),
  GEMINI_MODEL: optional(z.string().trim().min(1).default("gemini-2.5-flash")),
  MONGO_URI: z
    .string({ error: "MONGO_URI is required (e.g. mongodb://127.0.0.1:27017/w3_tutor_memory)" })
    .trim()
    .regex(/^mongodb(\+srv)?:\/\//, "MONGO_URI must start with mongodb:// or mongodb+srv://"),
  MONGO_SERVER_SELECTION_TIMEOUT_MS: optional(z.coerce.number().int().min(500).max(60000).default(5000)),
  PORT: optional(z.coerce.number().int().min(1).max(65535).default(4303)),
  LLM_TIMEOUT_MS: optional(z.coerce.number().int().min(1000).max(300000).default(30000)),
  LLM_TEMPERATURE: optional(z.coerce.number().min(0).max(2).default(0.3)),
  LLM_MAX_OUTPUT_TOKENS: optional(z.coerce.number().int().min(256).max(65536).default(4096)),
  // Classroom evidence switch (synthetic data only). Default off.
  LOG_MODEL_INPUT_PREVIEW: optional(z.enum(["true", "false"]).default("false")),
});

/** Reads and validates environment variables once at startup. Never logs secret values. */
export function loadConfig(env = process.env) {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  }
  const e = result.data;
  return Object.freeze({
    port: e.PORT,
    logModelInputPreview: e.LOG_MODEL_INPUT_PREVIEW === "true",
    mongo: Object.freeze({ uri: e.MONGO_URI, serverSelectionTimeoutMS: e.MONGO_SERVER_SELECTION_TIMEOUT_MS }),
    gemini: Object.freeze({
      apiKey: e.GEMINI_API_KEY,
      model: e.GEMINI_MODEL,
      timeoutMs: e.LLM_TIMEOUT_MS,
      temperature: e.LLM_TEMPERATURE,
      maxOutputTokens: e.LLM_MAX_OUTPUT_TOKENS,
    }),
  });
}

/** Database name only (host/credentials are never logged). */
export function describeMongoUri(uri) {
  try {
    const url = new URL(uri);
    return `${url.hostname}:${url.port || "27017"}${url.pathname}`;
  } catch {
    return "(unparseable MONGO_URI)";
  }
}
