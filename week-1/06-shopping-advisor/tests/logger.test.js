import { test } from "node:test";
import assert from "node:assert/strict";
import { redact } from "../src/core/logger.js";

test("redact hides key-shaped strings but not URLs that merely contain 'sk-' inside a word", () => {
  const url = "https://dev.to/kevinhall/backend-skills-employers-ask-for-in-2026-abcdefgh";
  assert.equal(redact(url), url);
  const fake = ["s", "k-"].join("") + "a".repeat(24);
  assert.equal(redact(`key=${fake} end`), "key=[REDACTED] end");
});
