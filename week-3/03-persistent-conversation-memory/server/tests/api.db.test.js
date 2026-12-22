// API + MongoDB tests (mongodb-memory-server + stub LLM), one block per acceptance-test row of the brief.
import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { DatabaseError } from "../src/core/errors.js";
import { Conversation } from "../src/models/Conversation.js";
import { Message } from "../src/models/Message.js";
import { createConversationRepository } from "../src/repositories/conversationRepository.js";
import { TUTOR_SYSTEM_PROMPT } from "../src/prompts/tutorPrompt.js";
import { chat, clear, createMemoryLogger, request } from "./helpers/http.js";
import { recallingStub, stubLlm } from "./helpers/stubLlm.js";
import { counts, startTestDb } from "./helpers/db.js";

const JS = "My preferred language is JavaScript.";
const PY = "My preferred language is Python.";
const WHICH = "Which programming language do I prefer?";
const ID_A = "3f0c9a52-6f1e-4c55-9d3e-1a2b3c4d5e6f";
const ID_B = "b7d1e2f3-0a4b-4c5d-8e6f-7a8b9c0d1e2f";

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

const makeApp = (llm, extra = {}) => createApp({ llm, logger: createMemoryLogger(), ...extra });
const roles = (input) => input.map((m) => m.role);
const getMessages = (app, id) => request(app, { method: "GET", path: `/api/conversations/${id}/messages` });
const list = (app) => request(app, { method: "GET", path: "/api/conversations" });

test("acceptance: fresh ID, successful first turn -> one conversation and two message documents", async () => {
  const llm = stubLlm("Noted: JavaScript.");
  const app = makeApp(llm);
  const res = await chat(app, ID_A, JS);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { conversationId: ID_A, response: "Noted: JavaScript." });
  assert.deepEqual(await counts(), { conversations: 1, messages: 2 });

  const conversation = await Conversation.findById(ID_A).lean();
  assert.equal(conversation.title, JS);
  assert.ok(conversation.createdAt instanceof Date && conversation.updatedAt instanceof Date);
  const messages = await Message.find({ conversationId: ID_A }).sort({ createdAt: 1, _id: 1 }).lean();
  assert.deepEqual(messages.map((m) => [m.role, m.content]), [
    ["user", JS],
    ["assistant", "Noted: JavaScript."],
  ]);
  assert.deepEqual(roles(llm.lastInput()), ["system", "user"]);
});

test("title is the first prompt truncated to 100 characters", async () => {
  const long = `Explain closures ${"x".repeat(200)}`;
  await chat(makeApp(stubLlm("ok")), ID_A, long);
  const conversation = await Conversation.findById(ID_A).lean();
  assert.equal(conversation.title, long.slice(0, 100));
  assert.equal(conversation.title.length, 100);
});

test("acceptance: second turn with the same ID -> same metadata (title kept, updatedAt touched), four messages", async () => {
  const llm = stubLlm("Noted.", "You prefer JavaScript.");
  const app = makeApp(llm);
  await chat(app, ID_A, JS);
  const first = await Conversation.findById(ID_A).lean();
  await new Promise((r) => setTimeout(r, 15));
  await chat(app, ID_A, WHICH);
  const second = await Conversation.findById(ID_A).lean();

  assert.deepEqual(await counts(), { conversations: 1, messages: 4 });
  assert.equal(second.title, JS, "title is insert-only ($setOnInsert)");
  assert.equal(second.createdAt.getTime(), first.createdAt.getTime());
  assert.ok(second.updatedAt > first.updatedAt, "updatedAt reflects the latest activity");
  // The model saw the stored history in chronological order, then the current prompt exactly once.
  const input = llm.lastInput();
  assert.deepEqual(roles(input), ["system", "user", "assistant", "user"]);
  assert.equal(input[0].content, TUTOR_SYSTEM_PROMPT);
  assert.deepEqual(input.slice(1).map((m) => m.content), [JS, "Noted.", WHICH]);
  assert.equal(input.filter((m) => m.content === WHICH).length, 1);
});

test("acceptance: restart backend (new connection + new app instance) and reuse the ID -> stored history informs the response", async () => {
  const llm = recallingStub();
  await chat(makeApp(llm), ID_A, JS);

  await db.reconnect(); // what a process restart does to the database connection
  const restarted = makeApp(llm); // fresh app, fresh service: nothing in RAM
  const res = await chat(restarted, ID_A, WHICH);
  assert.equal(res.status, 200);
  assert.equal(res.body.response, "You prefer JavaScript.");
  assert.deepEqual(roles(llm.lastInput()), ["system", "user", "assistant", "user"]);
  assert.equal(llm.lastInput()[1].content, JS);
});

test("acceptance: different ID -> no messages from the first conversation in context", async () => {
  const llm = recallingStub();
  const app = makeApp(llm);
  await chat(app, ID_A, JS);
  await chat(app, ID_B, PY);
  const res = await chat(app, ID_B, WHICH);
  assert.equal(res.body.response, "You prefer Python.");
  assert.ok(!JSON.stringify(llm.lastInput()).includes("JavaScript"));
  const fresh = await chat(app, "never-used-id", WHICH);
  assert.deepEqual(roles(llm.lastInput()), ["system", "user"]);
  assert.equal(fresh.body.response, "I do not have that earlier context in this conversation.");
});

test("acceptance: list conversations -> correct titles, latest activity first, only id/title/updatedAt", async () => {
  const llm = stubLlm("ok");
  const app = makeApp(llm);
  await chat(app, ID_A, JS);
  await new Promise((r) => setTimeout(r, 15));
  await chat(app, ID_B, PY);
  let res = await list(app);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.map((c) => [c.id, c.title]), [
    [ID_B, PY],
    [ID_A, JS],
  ]);
  assert.deepEqual(Object.keys(res.body[0]).sort(), ["id", "title", "updatedAt"]);
  assert.ok(!Number.isNaN(Date.parse(res.body[0].updatedAt)));

  await new Promise((r) => setTimeout(r, 15));
  await chat(app, ID_A, WHICH); // new activity on A moves it to the top
  res = await list(app);
  assert.deepEqual(res.body.map((c) => c.id), [ID_A, ID_B]);
  assert.equal(res.body[0].title, JS, "title unchanged by later turns");
});

test("list is an empty array when nothing is stored", async () => {
  const res = await list(makeApp(stubLlm("ok")));
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, []);
});

test("acceptance: read existing conversation -> ordered { role, content } messages; unknown -> 404; no model call", async () => {
  const llm = stubLlm("Noted.", "JavaScript.");
  const app = makeApp(llm);
  await chat(app, ID_A, JS);
  await chat(app, ID_A, WHICH);
  const callsBefore = llm.calls.length;

  const res = await getMessages(app, ID_A);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, {
    conversationId: ID_A,
    messages: [
      { role: "user", content: JS },
      { role: "assistant", content: "Noted." },
      { role: "user", content: WHICH },
      { role: "assistant", content: "JavaScript." },
    ],
  });

  const unknown = await getMessages(app, "unknown-conversation");
  assert.equal(unknown.status, 404);
  assert.deepEqual(unknown.body, { error: "Conversation not found" });

  const invalid = await getMessages(app, "bad%20id");
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error, "Invalid conversation ID");
  assert.equal(llm.calls.length, callsBefore, "GET routes never invoke the model");
});

test("acceptance: provider failure -> 502 and no new successful turn written (new and existing IDs)", async () => {
  const llm = stubLlm("Noted.", new Error("503 Service Unavailable"), new Error("timeout"));
  const logger = createMemoryLogger();
  const app = makeApp(llm, { logger });
  await chat(app, ID_A, JS);
  const before = await counts();
  const conv = await Conversation.findById(ID_A).lean();

  const failed = await chat(app, ID_A, "This prompt fails at the provider.");
  assert.equal(failed.status, 502);
  assert.deepEqual(failed.body, { error: "AI service failed to produce a response. Please try again later." });
  const failedNew = await chat(app, ID_B, PY);
  assert.equal(failedNew.status, 502);

  assert.deepEqual(await counts(), before);
  assert.equal(await Conversation.exists({ _id: ID_B }), null, "no metadata for a conversation whose first turn failed");
  assert.equal((await Conversation.findById(ID_A).lean()).updatedAt.getTime(), conv.updatedAt.getTime());
  assert.ok(logger.lines.some((l) => l.includes(`turn NOT written (provider failure) conversation=${ID_A} history=2 unchanged`)));
});

test("empty model answer -> 502 and nothing written", async () => {
  const app = makeApp(stubLlm("  "));
  const res = await chat(app, ID_A, JS);
  assert.equal(res.status, 502);
  assert.deepEqual(await counts(), { conversations: 0, messages: 0 });
});

test("database write fails after a successful model answer -> 500, never a false 200", async () => {
  const real = createConversationRepository();
  const failingWrites = {
    ...real,
    async saveTurn() {
      throw new DatabaseError("insert messages", { cause: new Error("simulated write failure") });
    },
  };
  const llm = stubLlm("A perfectly good answer.");
  const app = makeApp(llm, { repository: failingWrites });
  const res = await chat(app, ID_A, JS);
  assert.equal(res.status, 500);
  assert.deepEqual(res.body, { error: "Database operation failed. Please try again later." });
  assert.equal(llm.calls.length, 1, "the model did answer; the 500 is about persistence");
});

test("database read fails -> 500 before any model call (distinct from 502)", async () => {
  const failingReads = {
    ...createConversationRepository(),
    async getHistory() {
      throw new DatabaseError("read history", { cause: new Error("connection refused") });
    },
  };
  const llm = stubLlm("unused");
  const res = await chat(makeApp(llm, { repository: failingReads }), ID_A, JS);
  assert.equal(res.status, 500);
  assert.equal(llm.calls.length, 0);
});

for (const [name, body, field] of [
  ["missing conversationId", { prompt: "Hi" }, "conversationId"],
  ["empty prompt", { conversationId: ID_A, prompt: "" }, "prompt"],
  ["whitespace-only prompt", { conversationId: ID_A, prompt: "  \n " }, "prompt"],
  ["ID with invalid characters", { conversationId: "a b/c", prompt: "Hi" }, "conversationId"],
  ["101-character ID", { conversationId: "a".repeat(101), prompt: "Hi" }, "conversationId"],
]) {
  test(`400 (${name}): no model call and no database write`, async () => {
    const llm = stubLlm("unused");
    const res = await request(makeApp(llm), { path: "/api/tutor/chat", body });
    assert.equal(res.status, 400);
    assert.ok(res.body.details.some((d) => d.field === field));
    assert.equal(llm.calls.length, 0);
    assert.deepEqual(await counts(), { conversations: 0, messages: 0 });
  });
}

test("DELETE removes the conversation and its messages, leaves others intact, and is idempotent", async () => {
  const app = makeApp(stubLlm("ok"));
  await chat(app, ID_A, JS);
  await chat(app, ID_B, PY);
  assert.equal((await clear(app, ID_A)).status, 204);
  assert.deepEqual(await counts(ID_A), { conversations: 0, messages: 0 });
  assert.deepEqual(await counts(ID_B), { conversations: 1, messages: 2 });
  assert.equal((await getMessages(app, ID_A)).status, 404);
  assert.equal((await clear(app, ID_A)).status, 204);
  assert.equal((await clear(app, "bad%20id")).status, 400);
});

test("health reports the database state", async () => {
  const res = await request(makeApp(stubLlm("ok")), { method: "GET", path: "/health" });
  assert.deepEqual(res.body, { status: "ok", database: "connected" });
});
