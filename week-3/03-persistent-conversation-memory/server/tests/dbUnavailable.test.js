// "Database unavailable" acceptance row: the MongoDB server really goes away mid-run.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { createApp } from "../src/app.js";
import { Conversation } from "../src/models/Conversation.js";
import { chat, createMemoryLogger, request } from "./helpers/http.js";
import { stubLlm } from "./helpers/stubLlm.js";
import { startTestDb } from "./helpers/db.js";

let db;
let app;
let llm;
let logger;

before(async () => {
  db = await startTestDb();
  llm = stubLlm("Noted: JavaScript.");
  logger = createMemoryLogger();
  app = createApp({ llm, logger });
  const ok = await chat(app, "chat-a", "My preferred language is JavaScript.");
  assert.equal(ok.status, 200);
  assert.equal(await Conversation.countDocuments(), 1);
  await db.mongod.stop(); // MongoDB is now unreachable; the app keeps running
});

after(async () => {
  await mongoose.disconnect().catch(() => {});
});

test("acceptance: database unavailable -> chat answers a controlled 500, not 200 and not 502; model not called", async () => {
  const callsBefore = llm.calls.length;
  const res = await chat(app, "chat-a", "Which language do I prefer?");
  assert.equal(res.status, 500);
  assert.deepEqual(res.body, { error: "Database operation failed. Please try again later." });
  assert.equal(llm.calls.length, callsBefore, "history read failed first, so no model call was made");
  assert.ok(logger.lines.some((l) => l.includes("[database] POST /api/tutor/chat: read history failed -> 500")));
});

test("database unavailable -> GET /api/conversations and GET messages answer 500", async () => {
  const listed = await request(app, { method: "GET", path: "/api/conversations" });
  assert.equal(listed.status, 500);
  const read = await request(app, { method: "GET", path: "/api/conversations/chat-a/messages" });
  assert.equal(read.status, 500);
  assert.deepEqual(read.body, { error: "Database operation failed. Please try again later." });
});

test("validation still answers 400 without touching the database", async () => {
  const res = await request(app, { path: "/api/tutor/chat", body: { conversationId: "", prompt: "x" } });
  assert.equal(res.status, 400);
});
