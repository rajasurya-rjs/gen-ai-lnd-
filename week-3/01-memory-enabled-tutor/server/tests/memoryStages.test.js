// Stage 1 (stateless) and stage 2 (single shared array) memory, tested directly.
import test from "node:test";
import assert from "node:assert/strict";
import { createStatelessMemory } from "../src/memory/statelessMemory.js";
import { createArrayMemory, resetSharedArrayForTests } from "../src/memory/arrayMemory.js";
import { createMemoryForMode } from "../src/memory/index.js";
import { createMemoryLogger } from "./helpers/http.js";

test("stateless memory never returns history", () => {
  const memory = createStatelessMemory();
  memory.appendTurn("chat-a", "A1", "a1");
  assert.deepEqual(memory.getHistory("chat-a"), []);
  assert.deepEqual(memory.clear("chat-a"), { removedMessages: 0 });
});

test("array memory: conversation B reads conversation A's messages (shared-history leak)", () => {
  resetSharedArrayForTests();
  const memory = createArrayMemory();
  memory.appendTurn("chat-a", "My preferred language is JavaScript.", "Noted.");
  const seenByB = memory.getHistory("chat-b");
  assert.deepEqual(seenByB.map((m) => m.content), ["My preferred language is JavaScript.", "Noted."]);
});

test("array memory: every instance shares the same module-level array", () => {
  resetSharedArrayForTests();
  createArrayMemory().appendTurn("chat-a", "A1", "a1");
  assert.equal(createArrayMemory().getHistory("chat-z").length, 2);
});

test("array memory: clearing one ID wipes every conversation and logs a warning", () => {
  resetSharedArrayForTests();
  const logger = createMemoryLogger();
  const memory = createArrayMemory({ logger });
  memory.appendTurn("chat-a", "A1", "a1");
  memory.appendTurn("chat-b", "B1", "b1");
  assert.deepEqual(memory.clear("chat-a"), { removedMessages: 4 });
  assert.deepEqual(memory.getHistory("chat-b"), []);
  assert.ok(logger.lines.some((l) => l.includes("cannot clear only conversation=chat-a")));
});

test("createMemoryForMode selects the stage and rejects unknown modes", () => {
  assert.equal(createMemoryForMode("stateless").mode, "stateless");
  assert.equal(createMemoryForMode("array").mode, "array");
  assert.equal(createMemoryForMode("map").mode, "map");
  assert.throws(() => createMemoryForMode("redis"), /Unknown MEMORY_MODE/);
});
