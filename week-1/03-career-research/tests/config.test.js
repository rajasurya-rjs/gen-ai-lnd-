import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.js";
import { ConfigError } from "../src/core/errors.js";

const base = { GEMINI_API_KEY: "g-key", TAVILY_API_KEY: "t-key" };

test("applies defaults when only the keys are set", () => {
  const config = loadConfig(base);
  assert.equal(config.port, 4103);
  assert.equal(config.gemini.model, "gemini-2.5-flash");
  assert.equal(config.tavily.maxResults, 5);
});

test("both keys are required and placeholders are rejected", () => {
  assert.throws(() => loadConfig({ GEMINI_API_KEY: "g" }), (e) => e instanceof ConfigError && /TAVILY_API_KEY is required/.test(e.message));
  assert.throws(() => loadConfig({ TAVILY_API_KEY: "t" }), /GEMINI_API_KEY is required/);
  assert.throws(() => loadConfig({ ...base, TAVILY_API_KEY: "your_tavily_api_key_here" }), /placeholder/);
});

test("error message never echoes a key value", () => {
  try {
    loadConfig({ GEMINI_API_KEY: "super-secret-value", PORT: "nope", TAVILY_API_KEY: "" });
  } catch (err) {
    assert.doesNotMatch(err.message, /super-secret-value/);
  }
});
