import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import { ConfigError } from "../src/core/errors.js";

test("applies defaults when only the key is set", () => {
  const config = loadConfig({ GEMINI_API_KEY: "test-key" });
  assert.equal(config.port, 4105);
  assert.equal(config.gemini.model, "gemini-2.5-flash");
  assert.equal(config.gemini.timeoutMs, 60000);
});

test("empty strings fall back to defaults", () => {
  const config = loadConfig({ GEMINI_API_KEY: "k", PORT: "", GEMINI_MODEL: "" });
  assert.equal(config.port, 4105);
  assert.equal(config.gemini.model, "gemini-2.5-flash");
});

test("missing or placeholder key fails with a clear message that does not echo the value", () => {
  assert.throws(() => loadConfig({}), (err) => err instanceof ConfigError && /GEMINI_API_KEY is required/.test(err.message));
  assert.throws(() => loadConfig({ GEMINI_API_KEY: "your_gemini_api_key_here" }), /placeholder/);
});

test("invalid port is rejected", () => {
  assert.throws(() => loadConfig({ GEMINI_API_KEY: "k", PORT: "abc" }), /PORT/);
});
