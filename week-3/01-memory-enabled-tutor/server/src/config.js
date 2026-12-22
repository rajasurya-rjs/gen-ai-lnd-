import * as z from "zod";
import { ConfigError } from "./core/errors.js";

// Treat empty strings in .env as "not set" so defaults apply.
const optional = (schema) => z.preprocess((v) => (v === "" ? undefined : v), schema);
const PLACEHOLDER = /^(your[_-]|<|changeme|xxx)/i;

/** The three stages of the assignment, kept side by side in code and selected at startup. */
export const MEMORY_MODES = Object.freeze(["stateless", "array", "map"]);

const envSchema = z.object({
  GEMINI_API_KEY: z
    .string({ error: "GEMINI_API_KEY is required" })
    .trim()
    .min(1, "GEMINI_API_KEY is required")
    .refine((v) => !PLACEHOLDER.test(v), "GEMINI_API_KEY still has the placeholder value from .env.example"),
  GEMINI_MODEL: optional(z.string().trim().min(1).default("gemini-2.5-flash")),
  PORT: optional(z.coerce.number().int().min(1).max(65535).default(4301)),
  MEMORY_MODE: optional(z.enum(MEMORY_MODES, { error: `MEMORY_MODE must be one of ${MEMORY_MODES.join(", ")}` }).default("map")),
  LLM_TIMEOUT_MS: optional(z.coerce.number().int().min(1000).max(300000).default(30000)),
  LLM_TEMPERATURE: optional(z.coerce.number().min(0).max(2).default(0.3)),
  LLM_MAX_OUTPUT_TOKENS: optional(z.coerce.number().int().min(256).max(65536).default(4096)),
  // Classroom evidence switches (synthetic data only). Both default to off.
  LOG_MODEL_INPUT_PREVIEW: optional(z.enum(["true", "false"]).default("false")),
  SIMULATE_LLM_FAILURE_MARKER: optional(z.string().trim().min(8).max(100).optional()),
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
    memoryMode: e.MEMORY_MODE,
    logModelInputPreview: e.LOG_MODEL_INPUT_PREVIEW === "true",
    simulateFailureMarker: e.SIMULATE_LLM_FAILURE_MARKER,
    gemini: Object.freeze({
      apiKey: e.GEMINI_API_KEY,
      model: e.GEMINI_MODEL,
      timeoutMs: e.LLM_TIMEOUT_MS,
      temperature: e.LLM_TEMPERATURE,
      maxOutputTokens: e.LLM_MAX_OUTPUT_TOKENS,
    }),
  });
}
