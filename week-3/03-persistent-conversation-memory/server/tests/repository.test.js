// Repository-level tests: ordering, tie-breaker, projection, upsert semantics and indexes.
import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { Conversation } from "../src/models/Conversation.js";
import { Message } from "../src/models/Message.js";
import { createConversationRepository, titleFromPrompt } from "../src/repositories/conversationRepository.js";
import { startTestDb } from "./helpers/db.js";

let db;
before(async () => {
  db = await startTestDb();
});
after(async () => {
  await db.stop();
});
beforeEach(async () => {
  await db.reset();
});

test("saveTurn stores the pair with ONE shared createdAt; _id breaks the tie (user before assistant)", async () => {
  const fixed = new Date("2026-12-20T10:00:00.000Z");
  const repo = createConversationRepository({ now: () => fixed });
  await repo.saveTurn("chat-a", "question", "answer");
  const docs = await Message.find({ conversationId: "chat-a" }).lean();
  assert.equal(docs.length, 2);
  assert.ok(docs.every((d) => d.createdAt.getTime() === fixed.getTime()), "explicit createdAt kept by insertMany");
  const [user, assistant] = docs.sort((a, b) => (a._id.toString() < b._id.toString() ? -1 : 1));
  assert.equal(user.role, "user");
  assert.equal(assistant.role, "assistant");
  assert.deepEqual(await repo.getHistory("chat-a"), [
    { role: "user", content: "question" },
    { role: "assistant", content: "answer" },
  ]);
});

test("getHistory sorts by createdAt, then _id, regardless of insertion order", async () => {
  const t1 = new Date("2026-12-20T10:00:00.000Z");
  const t2 = new Date("2026-12-20T10:05:00.000Z");
  const id = (hex) => new mongoose.Types.ObjectId(hex.padStart(24, "0"));
  // Inserted deliberately out of order.
  await Message.insertMany([
    { _id: id("4"), conversationId: "c", role: "assistant", content: "a2", createdAt: t2 },
    { _id: id("1"), conversationId: "c", role: "user", content: "u1", createdAt: t1 },
    { _id: id("3"), conversationId: "c", role: "user", content: "u2", createdAt: t2 },
    { _id: id("2"), conversationId: "c", role: "assistant", content: "a1", createdAt: t1 },
  ]);
  const history = await createConversationRepository().getHistory("c");
  assert.deepEqual(history.map((m) => m.content), ["u1", "a1", "u2", "a2"]);
});

test("getHistory returns only { role, content } (lean + projection) for the requested ID only", async () => {
  const repo = createConversationRepository();
  await repo.saveTurn("chat-a", "A question", "A answer");
  await repo.saveTurn("chat-b", "B question", "B answer");
  const history = await repo.getHistory("chat-a");
  assert.deepEqual(history, [
    { role: "user", content: "A question" },
    { role: "assistant", content: "A answer" },
  ]);
  assert.ok(history.every((m) => Object.keys(m).join() === "role,content"));
  assert.deepEqual(await repo.getHistory("nobody"), []);
});

test("upsert: $setOnInsert keeps the original title; updatedAt moves forward on every turn", async () => {
  let clock = Date.parse("2026-12-20T10:00:00.000Z");
  const repo = createConversationRepository({ now: () => new Date((clock += 1000)) });
  const first = await repo.saveTurn("chat-a", "First prompt becomes the title", "ok");
  const c1 = await Conversation.findById("chat-a").lean();
  await new Promise((r) => setTimeout(r, 10));
  const second = await repo.saveTurn("chat-a", "A different second prompt", "ok");
  const c2 = await Conversation.findById("chat-a").lean();
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(c2.title, "First prompt becomes the title");
  assert.ok(c2.updatedAt > c1.updatedAt);
  assert.equal(await Conversation.countDocuments(), 1);
});

test("titleFromPrompt trims and truncates to 100 characters", () => {
  assert.equal(titleFromPrompt("  hello  "), "hello");
  assert.equal(titleFromPrompt("y".repeat(150)).length, 100);
});

test("listConversations maps _id -> id and sorts by updatedAt desc", async () => {
  const repo = createConversationRepository();
  await repo.saveTurn("older", "old", "ok");
  await new Promise((r) => setTimeout(r, 10));
  await repo.saveTurn("newer", "new", "ok");
  const listed = await repo.listConversations();
  assert.deepEqual(listed.map((c) => c.id), ["newer", "older"]);
  assert.equal(typeof listed[0].updatedAt, "string");
});

test("getConversationMessages returns null for an unknown conversation", async () => {
  assert.equal(await createConversationRepository().getConversationMessages("nope"), null);
});

test("indexes: compound { conversationId: 1, createdAt: 1, _id: 1 } exists on messages", async () => {
  const indexes = await Message.collection.indexes();
  const compound = indexes.find((i) => JSON.stringify(i.key) === JSON.stringify({ conversationId: 1, createdAt: 1, _id: 1 }));
  assert.ok(compound, JSON.stringify(indexes.map((i) => i.key)));
});

test("schema validation: role must be user/assistant and conversationId is required", async () => {
  await assert.rejects(() => Message.create({ conversationId: "c", role: "system", content: "x" }), /role/);
  await assert.rejects(() => Message.create({ role: "user", content: "x" }), /conversationId/);
});
