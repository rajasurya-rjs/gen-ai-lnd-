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
  PORT: optional(z.coerce.number().int().min(1).max(65535).default(4102)),
  LLM_TIMEOUT_MS: optional(z.coerce.number().int().min(1000).max(300000).default(30000)),
  LLM_TEMPERATURE: optional(z.coerce.number().min(0).max(2).default(0.2)),
  LLM_MAX_OUTPUT_TOKENS: optional(z.coerce.number().int().min(256).max(65536).default(4096)),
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
    gemini: Object.freeze({
      apiKey: e.GEMINI_API_KEY,
      model: e.GEMINI_MODEL,
      timeoutMs: e.LLM_TIMEOUT_MS,
      temperature: e.LLM_TEMPERATURE,
      maxOutputTokens: e.LLM_MAX_OUTPUT_TOKENS,
    }),
  });
}
