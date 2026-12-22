// Assignment 03 bonus: reopening saved conversations (reducer + API helpers), no browser needed.
import test from "node:test";
import assert from "node:assert/strict";
import { chatReducer, createInitialState, selectActiveChat, selectChatList } from "../src/state/chatState.js";
import { getConversationMessages, listConversations } from "../src/api.js";

const saved = [
  { id: "conv-new", title: "Which programming language did I say I prefer?", updatedAt: "2026-12-22T10:05:00.000Z" },
  { id: "conv-old", title: "My preferred language is JavaScript.", updatedAt: "2026-12-22T10:00:00.000Z" },
];

test("start-up: the list is loading and sending waits for nothing but a loaded chat", () => {
  const s = createInitialState(() => "local-1");
  assert.equal(s.listStatus, "loading");
  assert.equal(selectActiveChat(s).loaded, true);
});

test("HISTORY_LOADED replaces the untouched start-up chat and opens the most recent saved chat", () => {
  const s = chatReducer(createInitialState(() => "local-1"), { type: "HISTORY_LOADED", conversations: saved });
  assert.deepEqual(s.order, ["conv-new", "conv-old"]);
  assert.equal(s.activeId, "conv-new");
  assert.equal(s.chats["local-1"], undefined);
  assert.deepEqual(
    selectChatList(s).map((c) => [c.title, c.loaded, c.persisted]),
    [
      [saved[0].title, false, true],
      [saved[1].title, false, true],
    ]
  );
  assert.equal(s.listStatus, "ready");
});

test("HISTORY_LOADED with no saved chats keeps the empty local chat", () => {
  const s = chatReducer(createInitialState(() => "local-1"), { type: "HISTORY_LOADED", conversations: [] });
  assert.deepEqual(s.order, ["local-1"]);
  assert.equal(s.activeId, "local-1");
});

test("HISTORY_LOADED keeps a local chat the user already typed into (on top, still active)", () => {
  let s = createInitialState(() => "local-1");
  s = chatReducer(s, { type: "SEND_START", id: "local-1", text: "Hi" });
  s = chatReducer(s, { type: "SEND_SUCCESS", id: "local-1", response: "Hello" });
  s = chatReducer(s, { type: "HISTORY_LOADED", conversations: saved });
  assert.deepEqual(s.order, ["local-1", "conv-new", "conv-old"]);
  assert.equal(s.activeId, "local-1");
});

test("a saved chat cannot be sent to until its messages are loaded; MESSAGES_LOADED restores them", () => {
  let s = chatReducer(createInitialState(() => "local-1"), { type: "HISTORY_LOADED", conversations: saved });
  assert.equal(chatReducer(s, { type: "SEND_START", id: "conv-new", text: "follow-up" }), s);
  s = chatReducer(s, {
    type: "MESSAGES_LOADED",
    id: "conv-new",
    messages: [
      { role: "user", content: "Which programming language did I say I prefer?" },
      { role: "assistant", content: "You have not told me yet." },
    ],
  });
  assert.equal(s.chats["conv-new"].loaded, true);
  assert.deepEqual(s.chats["conv-new"].messages.map((m) => m.role), ["user", "assistant"]);
  const sending = chatReducer(s, { type: "SEND_START", id: "conv-new", text: "follow-up" });
  assert.equal(sending.pendingId, "conv-new");
  assert.equal(sending.chats["conv-new"].title, saved[0].title, "server title is kept");
});

test("MESSAGES_FAILED with 404 turns the chat into an empty unsaved chat; other errors keep it retryable", () => {
  const s = chatReducer(createInitialState(() => "local-1"), { type: "HISTORY_LOADED", conversations: saved });
  const gone = chatReducer(s, { type: "MESSAGES_FAILED", id: "conv-new", error: "Conversation not found (HTTP 404)", notFound: true });
  assert.deepEqual([gone.chats["conv-new"].loaded, gone.chats["conv-new"].persisted], [true, false]);
  const down = chatReducer(s, { type: "MESSAGES_FAILED", id: "conv-new", error: "Database operation failed (HTTP 500)" });
  assert.deepEqual([down.chats["conv-new"].loaded, down.chats["conv-new"].persisted], [false, true]);
  assert.match(down.chats["conv-new"].error, /HTTP 500/);
});

test("HISTORY_FAILED records the error; the local chat stays usable", () => {
  const s = chatReducer(createInitialState(() => "local-1"), { type: "HISTORY_FAILED", error: "Database operation failed (HTTP 500)" });
  assert.equal(s.listStatus, "failed");
  assert.match(s.listError, /HTTP 500/);
  assert.equal(chatReducer(s, { type: "SEND_START", id: "local-1", text: "hi" }).pendingId, "local-1");
});

test("a successful send marks a new chat as persisted", () => {
  let s = createInitialState(() => "local-1");
  s = chatReducer(s, { type: "SEND_START", id: "local-1", text: "Hi" });
  s = chatReducer(s, { type: "SEND_SUCCESS", id: "local-1", response: "Hello" });
  assert.equal(s.chats["local-1"].persisted, true);
});

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("listConversations GETs /api/conversations and returns the array", async () => {
  const calls = [];
  const list = await listConversations(async (url, init) => {
    calls.push([url, init.method]);
    return json(200, saved);
  });
  assert.deepEqual(calls, [["/api/conversations", "GET"]]);
  assert.deepEqual(list, saved);
  await assert.rejects(() => listConversations(async () => json(500, { error: "Database operation failed. Please try again later." })), /HTTP 500/);
});

test("getConversationMessages GETs the messages route; 404 surfaces as status 404", async () => {
  const calls = [];
  const messages = await getConversationMessages("conv-old", async (url) => {
    calls.push(url);
    return json(200, { conversationId: "conv-old", messages: [{ role: "user", content: "x" }] });
  });
  assert.deepEqual(calls, ["/api/conversations/conv-old/messages"]);
  assert.deepEqual(messages, [{ role: "user", content: "x" }]);
  await assert.rejects(
    () => getConversationMessages("gone", async () => json(404, { error: "Conversation not found" })),
    (err) => err.status === 404 && /Conversation not found \(HTTP 404\)/.test(err.message)
  );
});
