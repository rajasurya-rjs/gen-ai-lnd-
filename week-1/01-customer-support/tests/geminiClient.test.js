import { test } from "node:test";
import assert from "node:assert/strict";
import { createGeminiTextGenerator } from "../src/llm/geminiClient.js";

test("calls models.generateContent with model, prompt and config, and returns result.text", async () => {
  const calls = [];
  const client = { models: { generateContent: async (req) => (calls.push(req), { text: "Hello there" }) } };
  const gen = createGeminiTextGenerator({ model: "m-1", temperature: 0.3, maxOutputTokens: 512, client });
  const text = await gen.generateText({ systemInstruction: "SYS", prompt: "PROMPT" });
  assert.equal(text, "Hello there");
  assert.deepEqual(calls[0], { model: "m-1", contents: "PROMPT", config: { systemInstruction: "SYS", temperature: 0.3, maxOutputTokens: 512 } });
});

test("returns an empty string when the SDK response has no text", async () => {
  const client = { models: { generateContent: async () => ({ candidates: [] }) } };
  const gen = createGeminiTextGenerator({ model: "m", client });
  assert.equal(await gen.generateText({ systemInstruction: "", prompt: "" }), "");
});
