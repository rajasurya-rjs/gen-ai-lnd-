import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import { createLlm } from "../src/services/llm.service.js";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { redact } from "../src/core/logger.js";

const base = { GEMINI_API_KEY: "test-key-not-real", MONGO_URI: "mongodb://127.0.0.1:27017/w2_studypilot" };

test("defaults: gemini-2.5-flash, port 4201, CORS origin 5201, >= 4096 output tokens", () => {
  const c = loadConfig(base);
  assert.equal(c.gemini.model, "gemini-2.5-flash");
  assert.equal(c.port, 4201);
  assert.equal(c.clientOrigin, "http://localhost:5201");
  assert.ok(c.gemini.maxOutputTokens >= 4096);
});

test("GEMINI_MODEL is configurable from env; empty values fall back to defaults", () => {
  assert.equal(loadConfig({ ...base, GEMINI_MODEL: "gemini-flash-latest" }).gemini.model, "gemini-flash-latest");
  assert.equal(loadConfig({ ...base, GEMINI_MODEL: "", PORT: "" }).gemini.model, "gemini-2.5-flash");
});

test("missing or placeholder GEMINI_API_KEY and missing/invalid MONGO_URI fail at startup", () => {
  assert.throws(() => loadConfig({ MONGO_URI: base.MONGO_URI }), /GEMINI_API_KEY is required/);
  assert.throws(() => loadConfig({ ...base, GEMINI_API_KEY: "your_gemini_api_key_here" }), /placeholder/);
  assert.throws(() => loadConfig({ GEMINI_API_KEY: "k" }), /MONGO_URI is required/);
  assert.throws(() => loadConfig({ ...base, MONGO_URI: "http://localhost" }), /must start with mongodb/);
});

test("createLlm builds one LangChain ChatGoogleGenerativeAI with the configured model (no network call)", () => {
  const llm = createLlm(loadConfig({ ...base, GEMINI_MODEL: "gemini-2.5-flash" }).gemini);
  assert.ok(llm instanceof ChatGoogleGenerativeAI);
  assert.equal(llm.model, "gemini-2.5-flash");
});

test("logger redaction removes key-shaped strings", () => {
  const fakeGoogleKey = ["AI", "za", "Sy", "ABCDEFGHIJKLMNOPQRSTUVWXYZ012345"].join("");
  assert.equal(redact(`key ${fakeGoogleKey} end`), "key [REDACTED] end");
});
