import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import { withSimulatedFailures } from "../src/llm/faultInjection.js";
import { buildModelMessages, describeModelInput } from "../src/prompts/tutorPrompt.js";
import { aiMessageText } from "../src/services/tutorService.js";
import { redact } from "../src/core/logger.js";
import { stubLlm } from "./helpers/stubLlm.js";

const KEY = "test-key-not-real";

test("defaults: port 4301, MEMORY_MODE=map, gemini-2.5-flash, previews off", () => {
  const c = loadConfig({ GEMINI_API_KEY: KEY });
  assert.equal(c.port, 4301);
  assert.equal(c.memoryMode, "map");
  assert.equal(c.gemini.model, "gemini-2.5-flash");
  assert.equal(c.gemini.maxOutputTokens, 4096);
  assert.equal(c.logModelInputPreview, false);
  assert.equal(c.simulateFailureMarker, undefined);
});

test("MEMORY_MODE accepts the three stages and rejects anything else", () => {
  for (const mode of ["stateless", "array", "map"]) {
    assert.equal(loadConfig({ GEMINI_API_KEY: KEY, MEMORY_MODE: mode }).memoryMode, mode);
  }
  assert.throws(() => loadConfig({ GEMINI_API_KEY: KEY, MEMORY_MODE: "redis" }), /MEMORY_MODE must be one of/);
});

test("missing or placeholder API key is rejected without echoing it", () => {
  assert.throws(() => loadConfig({}), /GEMINI_API_KEY is required/);
  assert.throws(() => loadConfig({ GEMINI_API_KEY: "your_gemini_api_key_here" }), /placeholder/);
});

test("buildModelMessages maps stored roles to System/Human/AI messages", () => {
  const messages = buildModelMessages(
    [
      { role: "user", content: "u1" },
      { role: "assistant", content: "a1" },
    ],
    "now"
  );
  assert.deepEqual(describeModelInput(messages), { count: 4, roles: ["system", "user", "assistant", "user"] });
  assert.throws(() => buildModelMessages([{ role: "system", content: "x" }], "now"), /Unsupported history role/);
});

test("aiMessageText handles string and content-block answers", () => {
  assert.equal(aiMessageText({ content: "hi" }), "hi");
  assert.equal(aiMessageText({ content: [{ type: "text", text: "a" }, { type: "thinking", thinking: "x" }, { type: "text", text: "b" }] }), "ab");
  assert.equal(aiMessageText(undefined), "");
});

test("simulated failure wrapper only fails prompts that contain the marker", async () => {
  const marker = "__simulate_provider_failure__";
  const llm = withSimulatedFailures(stubLlm("real answer"), { marker });
  const ok = await llm.invoke(buildModelMessages([], "normal prompt"));
  assert.equal(ok.content, "real answer");
  await assert.rejects(() => llm.invoke(buildModelMessages([], `please fail ${marker}`)), /Simulated provider failure/);
  // Marker in HISTORY (not the current prompt) does not trigger it.
  const fromHistory = await llm.invoke(buildModelMessages([{ role: "user", content: marker }, { role: "assistant", content: "x" }], "next"));
  assert.equal(fromHistory.content, "real answer");
  const passthrough = stubLlm("x");
  assert.equal(withSimulatedFailures(passthrough, { marker: undefined }), passthrough);
});

test("logger redacts key-shaped strings", () => {
  // Built at runtime so no key-shaped literal exists in the repository.
  const fakeKey = ["AI", "za", "SyFAKE", "0".repeat(30)].join("");
  assert.equal(redact(`key=${fakeKey}`), "key=[REDACTED]");
});
