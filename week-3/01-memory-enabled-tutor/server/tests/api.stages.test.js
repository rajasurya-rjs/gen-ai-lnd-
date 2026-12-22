// The two earlier stages through the real HTTP API, compared with the Map stage on the same script.
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { resetSharedArrayForTests } from "../src/memory/arrayMemory.js";
import { chat, clear, createMemoryLogger } from "./helpers/http.js";
import { recallingStub } from "./helpers/stubLlm.js";

const JS = "My preferred language is JavaScript.";
const PY = "My preferred language is Python.";
const WHICH = "Which programming language do I prefer?";

/** Same synthetic script for every stage: A says JS, B says Python, then B asks. */
async function runScript(memoryMode) {
  resetSharedArrayForTests();
  const llm = recallingStub();
  const app = createApp({ llm, logger: createMemoryLogger(), memoryMode });
  await chat(app, "chat-a", JS);
  await chat(app, "chat-b", PY);
  const res = await chat(app, "chat-b", WHICH);
  return { app, llm, answer: res.body.response, rolesSeenByB: llm.lastInput().map((m) => m.role) };
}

test("stage 1 stateless: the follow-up has no context (system + current user only)", async () => {
  const { llm, answer, rolesSeenByB } = await runScript("stateless");
  assert.deepEqual(rolesSeenByB, ["system", "user"]);
  assert.ok(llm.inputs().every((input) => input.length === 2));
  assert.equal(answer, "I do not have that earlier context in this conversation.");
});

test("stage 2 shared array: chat B's model input contains chat A's messages (leak)", async () => {
  const { llm, answer, rolesSeenByB } = await runScript("array");
  assert.deepEqual(rolesSeenByB, ["system", "user", "assistant", "user", "assistant", "user"]);
  assert.ok(JSON.stringify(llm.lastInput()).includes("JavaScript"), "A's message leaked into B");
  assert.equal(answer, "You prefer JavaScript."); // wrong answer for B, caused by the leak
});

test("stage 2 shared array: clearing chat A also wipes chat B", async () => {
  const { app, llm } = await runScript("array");
  await clear(app, "chat-a");
  await chat(app, "chat-b", WHICH);
  assert.deepEqual(llm.lastInput().map((m) => m.role), ["system", "user"]);
});

test("stage 3 Map: chat B sees only its own history and answers Python", async () => {
  const { llm, answer, rolesSeenByB } = await runScript("map");
  assert.deepEqual(rolesSeenByB, ["system", "user", "assistant", "user"]);
  assert.ok(!JSON.stringify(llm.lastInput()).includes("JavaScript"));
  assert.equal(answer, "You prefer Python.");
});
