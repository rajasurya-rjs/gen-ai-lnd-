import test from "node:test";
import assert from "node:assert/strict";
import { describeMongoUri, loadConfig } from "../src/config.js";
import { buildModelMessages, describeModelInput } from "../src/prompts/tutorPrompt.js";
import { aiMessageText, invokeWithTimeout } from "../src/services/tutorService.js";
import { redact } from "../src/core/logger.js";

const BASE = { GEMINI_API_KEY: "test-key-not-real", MONGO_URI: "mongodb://127.0.0.1:27017/w3_tutor_memory" };

test("defaults: port 4303, gemini-2.5-flash, 5 s server selection timeout, previews off", () => {
  const c = loadConfig(BASE);
  assert.equal(c.port, 4303);
  assert.equal(c.gemini.model, "gemini-2.5-flash");
  assert.equal(c.mongo.serverSelectionTimeoutMS, 5000);
  assert.equal(c.logModelInputPreview, false);
});

test("MONGO_URI is required and must be a mongodb URI", () => {
  assert.throws(() => loadConfig({ GEMINI_API_KEY: "k" }), /MONGO_URI is required/);
  assert.throws(() => loadConfig({ ...BASE, MONGO_URI: "postgres://x" }), /must start with mongodb/);
});

test("missing or placeholder API key is rejected", () => {
  assert.throws(() => loadConfig({ MONGO_URI: BASE.MONGO_URI }), /GEMINI_API_KEY is required/);
  assert.throws(() => loadConfig({ ...BASE, GEMINI_API_KEY: "your_gemini_api_key_here" }), /placeholder/);
});

test("describeMongoUri never prints credentials", () => {
  assert.equal(describeMongoUri("mongodb://user:secret@db.example:27018/w3"), "db.example:27018/w3");
  assert.equal(describeMongoUri("mongodb://127.0.0.1/w3_tutor_memory"), "127.0.0.1:27017/w3_tutor_memory");
});

test("buildModelMessages: system, then history in order, then the current prompt", () => {
  const messages = buildModelMessages(
    [
      { role: "user", content: "u1" },
      { role: "assistant", content: "a1" },
    ],
    "now"
  );
  assert.deepEqual(describeModelInput(messages), { count: 4, roles: ["system", "user", "assistant", "user"] });
});

test("aiMessageText handles string and content-block answers", () => {
  assert.equal(aiMessageText({ content: "hi" }), "hi");
  assert.equal(aiMessageText({ content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] }), "ab");
});

test("invokeWithTimeout rejects when the model hangs", async () => {
  await assert.rejects(() => invokeWithTimeout({ invoke: () => new Promise(() => {}) }, [], 30), /timed out/);
});

test("logger redacts key-shaped strings", () => {
  const fakeKey = ["AI", "za", "SyFAKE", "0".repeat(30)].join("");
  assert.equal(redact(`key=${fakeKey}`), "key=[REDACTED]");
});
