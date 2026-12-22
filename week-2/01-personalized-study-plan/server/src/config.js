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
  LLM_TEMPERATURE: optional(z.coerce.number().min(0).max(2).default(0.4)),
  LLM_MAX_OUTPUT_TOKENS: optional(z.coerce.number().int().min(16).max(65536).default(8192)),
  LLM_TIMEOUT_MS: optional(z.coerce.number().int().min(1000).max(300000).default(90000)),
  MONGO_URI: z
    .string({ error: "MONGO_URI is required (e.g. mongodb://127.0.0.1:27017/w2_studypilot)" })
    .trim()
    .regex(/^mongodb(\+srv)?:\/\//, "MONGO_URI must start with mongodb:// or mongodb+srv://"),
  PORT: optional(z.coerce.number().int().min(1).max(65535).default(4201)),
  CLIENT_ORIGIN: optional(z.string().trim().min(1).default("http://localhost:5201")),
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
    clientOrigin: e.CLIENT_ORIGIN,
    mongoUri: e.MONGO_URI,
    gemini: Object.freeze({
      apiKey: e.GEMINI_API_KEY,
      model: e.GEMINI_MODEL,
      temperature: e.LLM_TEMPERATURE,
      maxOutputTokens: e.LLM_MAX_OUTPUT_TOKENS,
      timeoutMs: e.LLM_TIMEOUT_MS,
    }),
  });
}

/** Database name from a MongoDB URI, for log lines (never logs credentials). */
export function describeMongoUri(uri) {
  try {
    const u = new URL(uri);
    return `${u.protocol}//${u.hostname}${u.port ? `:${u.port}` : ""}${u.pathname}`;
  } catch {
    return "(unparseable MONGO_URI)";
  }
}
