// Bonus: dependency-free unit tests for the Map-based memory service (node:test only).
import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryService } from "../src/memory/memoryService.js";

test("unseen ID: get/getHistory return an empty array and do not create an entry", () => {
  const memory = createMemoryService();
  assert.deepEqual(memory.get("never-seen"), []);
  assert.deepEqual(memory.getHistory("never-seen"), []);
  assert.equal(memory.has("never-seen"), false);
  assert.deepEqual(memory.stats(), { conversations: 0, messages: 0 });
});

test("appendTurn stores the user and assistant messages together, in order", () => {
  const memory = createMemoryService();
  memory.appendTurn("chat-a", "My preferred language is JavaScript.", "Noted: JavaScript.");
  assert.equal(memory.has("chat-a"), true);
  assert.deepEqual(memory.getHistory("chat-a"), [
    { role: "user", content: "My preferred language is JavaScript." },
    { role: "assistant", content: "Noted: JavaScript." },
  ]);
  memory.appendTurn("chat-a", "Which language?", "JavaScript.");
  assert.deepEqual(
    memory.getHistory("chat-a").map((m) => m.role),
    ["user", "assistant", "user", "assistant"]
  );
});

test("histories are partitioned by conversation ID", () => {
  const memory = createMemoryService();
  memory.appendTurn("chat-a", "A1", "a1");
  memory.appendTurn("chat-b", "B1", "b1");
  assert.deepEqual(memory.getHistory("chat-a").map((m) => m.content), ["A1", "a1"]);
  assert.deepEqual(memory.getHistory("chat-b").map((m) => m.content), ["B1", "b1"]);
  assert.deepEqual(memory.stats(), { conversations: 2, messages: 4 });
});

test("getHistory returns a copy: mutating it does not change stored history", () => {
  const memory = createMemoryService();
  memory.appendTurn("chat-a", "A1", "a1");
  const copy = memory.getHistory("chat-a");
  copy.push({ role: "user", content: "injected" });
  copy[0].content = "changed";
  assert.deepEqual(memory.getHistory("chat-a").map((m) => m.content), ["A1", "a1"]);
});

test("set stores a copy of the array it is given", () => {
  const memory = createMemoryService();
  const list = [{ role: "user", content: "x" }];
  memory.set("chat-a", list);
  list.push({ role: "assistant", content: "y" });
  assert.equal(memory.get("chat-a").length, 1);
});

test("clear / delete removes one conversation and leaves the others intact", () => {
  const memory = createMemoryService();
  memory.appendTurn("chat-a", "A1", "a1");
  memory.appendTurn("chat-b", "B1", "b1");
  assert.deepEqual(memory.clear("chat-a"), { removedMessages: 2 });
  assert.equal(memory.has("chat-a"), false);
  assert.deepEqual(memory.getHistory("chat-a"), []);
  assert.deepEqual(memory.getHistory("chat-b").map((m) => m.content), ["B1", "b1"]);
  assert.equal(memory.delete("chat-b"), true);
  assert.equal(memory.delete("chat-b"), false);
});

test("clearing an unknown ID is a harmless no-op", () => {
  const memory = createMemoryService();
  memory.appendTurn("chat-b", "B1", "b1");
  assert.deepEqual(memory.clear("chat-x"), { removedMessages: 0 });
  assert.deepEqual(memory.stats(), { conversations: 1, messages: 2 });
});

test("reusing a cleared ID starts from an empty history", () => {
  const memory = createMemoryService();
  memory.appendTurn("chat-a", "A1", "a1");
  memory.clear("chat-a");
  memory.appendTurn("chat-a", "A2", "a2");
  assert.deepEqual(memory.getHistory("chat-a").map((m) => m.content), ["A2", "a2"]);
});

test("each service instance has its own Map (a restarted backend starts empty)", () => {
  const before = createMemoryService();
  before.appendTurn("chat-a", "A1", "a1");
  const afterRestart = createMemoryService();
  assert.deepEqual(afterRestart.getHistory("chat-a"), []);
  assert.deepEqual(afterRestart.stats(), { conversations: 0, messages: 0 });
});
