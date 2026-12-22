// Pure chat-state logic (reducer + selectors) tested with node:test - the Assignment 02 rules still hold; history-loading tests are in history.test.js.
import test from "node:test";
import assert from "node:assert/strict";
import {
  chatReducer,
  createInitialState,
  isPending,
  selectActiveChat,
  selectChatList,
  titleFromPrompt,
  TITLE_MAX,
} from "../src/state/chatState.js";

/** Deterministic ID factory standing in for crypto.randomUUID(). */
function idFactory() {
  let n = 0;
  return () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
}

const reduce = (state, ...actions) => actions.reduce(chatReducer, state);

test("initial state: one empty chat, active, nothing pending; the ID factory is called once", () => {
  let calls = 0;
  const state = createInitialState(() => `id-${++calls}`);
  assert.equal(calls, 1);
  assert.equal(state.activeId, "id-1");
  assert.deepEqual(selectActiveChat(state), { id: "id-1", title: "", messages: [], error: null, loaded: true, persisted: false });
  assert.equal(isPending(state), false);
});

test("New chat B gets a new ID, an empty transcript and becomes active; A is kept", () => {
  const ids = idFactory();
  const a = createInitialState(ids);
  const idA = a.activeId;
  const withMsg = reduce(a, { type: "SEND_START", id: idA, text: "Hi" }, { type: "SEND_SUCCESS", id: idA, response: "Hello" });
  const idB = ids();
  const b = chatReducer(withMsg, { type: "NEW_CHAT", id: idB });
  assert.notEqual(idB, idA);
  assert.equal(b.activeId, idB);
  assert.deepEqual(selectActiveChat(b).messages, []);
  assert.deepEqual(b.order, [idB, idA], "newest chat first");
  assert.equal(b.chats[idA].messages.length, 2);
});

test("two messages in chat A keep the same conversation ID; title = first message", () => {
  const state0 = createInitialState(idFactory());
  const id = state0.activeId;
  const state = reduce(
    state0,
    { type: "SEND_START", id, text: "My preferred language is JavaScript." },
    { type: "SEND_SUCCESS", id, response: "Noted." },
    { type: "SEND_START", id, text: "Which language do I prefer?" },
    { type: "SEND_SUCCESS", id, response: "JavaScript." }
  );
  assert.equal(state.activeId, id);
  assert.equal(Object.keys(state.chats).length, 1);
  assert.equal(state.chats[id].title, "My preferred language is JavaScript.");
  assert.deepEqual(
    state.chats[id].messages.map((m) => [m.role, m.content]),
    [
      ["user", "My preferred language is JavaScript."],
      ["assistant", "Noted."],
      ["user", "Which language do I prefer?"],
      ["assistant", "JavaScript."],
    ]
  );
});

test("title comes from the first message only, truncated; later messages do not rename the chat", () => {
  const long = "x".repeat(200);
  assert.equal(titleFromPrompt(long).length, TITLE_MAX);
  assert.ok(titleFromPrompt(long).endsWith("…"));
  assert.equal(titleFromPrompt("  first line\nsecond line "), "first line");
  const s0 = createInitialState(idFactory());
  const id = s0.activeId;
  const s = reduce(s0, { type: "SEND_START", id, text: "First" }, { type: "SEND_SUCCESS", id, response: "ok" }, { type: "SEND_START", id, text: "Second" });
  assert.equal(s.chats[id].title, "First");
});

test("switching back to A restores A's transcript", () => {
  const ids = idFactory();
  const s0 = createInitialState(ids);
  const idA = s0.activeId;
  const idB = ids();
  const s = reduce(
    s0,
    { type: "SEND_START", id: idA, text: "A question" },
    { type: "SEND_SUCCESS", id: idA, response: "A answer" },
    { type: "NEW_CHAT", id: idB },
    { type: "SEND_START", id: idB, text: "B question" },
    { type: "SEND_SUCCESS", id: idB, response: "B answer" },
    { type: "SELECT_CHAT", id: idA }
  );
  assert.equal(s.activeId, idA);
  assert.deepEqual(selectActiveChat(s).messages.map((m) => m.content), ["A question", "A answer"]);
});

test("while a request is pending: switching, New chat, sending again, delete and clear are ignored", () => {
  const ids = idFactory();
  const s0 = createInitialState(ids);
  const idA = s0.activeId;
  const idB = ids();
  const withB = reduce(s0, { type: "NEW_CHAT", id: idB }, { type: "SELECT_CHAT", id: idA });
  const pending = chatReducer(withB, { type: "SEND_START", id: idA, text: "slow question" });
  assert.equal(pending.pendingId, idA);
  assert.equal(chatReducer(pending, { type: "SELECT_CHAT", id: idB }), pending);
  assert.equal(chatReducer(pending, { type: "NEW_CHAT", id: ids() }), pending);
  assert.equal(chatReducer(pending, { type: "SEND_START", id: idA, text: "second" }), pending);
  assert.equal(chatReducer(pending, { type: "DELETE_CHAT", id: idB, replacementId: ids() }), pending);
  assert.equal(chatReducer(pending, { type: "CLEAR_CHAT", id: idA }), pending);
});

test("a reply is routed to the ORIGINATING chat even if another chat is active", () => {
  const ids = idFactory();
  const s0 = createInitialState(ids);
  const idA = s0.activeId;
  const idB = ids();
  const started = reduce(s0, { type: "NEW_CHAT", id: idB }, { type: "SELECT_CHAT", id: idA }, { type: "SEND_START", id: idA, text: "Question in A" });
  // Simulate the UI having moved to B (e.g. a future version that allows switching while pending).
  const movedToB = { ...started, activeId: idB };
  const done = chatReducer(movedToB, { type: "SEND_SUCCESS", id: idA, response: "Answer for A" });
  assert.deepEqual(done.chats[idA].messages.map((m) => m.content), ["Question in A", "Answer for A"]);
  assert.deepEqual(done.chats[idB].messages, []);
  assert.equal(done.activeId, idB);
  assert.equal(done.pendingId, null);
});

test("failure: no assistant message is fabricated; user message marked failed; error stored on that chat", () => {
  const s0 = createInitialState(idFactory());
  const id = s0.activeId;
  const s = reduce(
    s0,
    { type: "SEND_START", id, text: "Explain hoisting" },
    { type: "SEND_FAILURE", id, error: "AI service failed to produce a response. Please try again later. (HTTP 502)" }
  );
  const chat = s.chats[id];
  assert.equal(chat.messages.filter((m) => m.role === "assistant").length, 0);
  assert.equal(chat.messages[0].status, "failed");
  assert.match(chat.error, /HTTP 502/);
  assert.equal(s.pendingId, null, "the UI unlocks after a failure");
  const dismissed = chatReducer(s, { type: "DISMISS_ERROR", id });
  assert.equal(dismissed.chats[id].error, null);
});

test("a new send clears the previous error; success marks the user message as sent", () => {
  const s0 = createInitialState(idFactory());
  const id = s0.activeId;
  const s = reduce(
    s0,
    { type: "SEND_START", id, text: "one" },
    { type: "SEND_FAILURE", id, error: "boom" },
    { type: "SEND_START", id, text: "two" }
  );
  assert.equal(s.chats[id].error, null);
  const done = chatReducer(s, { type: "SEND_SUCCESS", id, response: "ok" });
  assert.deepEqual(done.chats[id].messages.map((m) => m.status), ["failed", "sent", undefined]);
});

test("empty or whitespace-only input is not sent", () => {
  const s0 = createInitialState(idFactory());
  assert.equal(chatReducer(s0, { type: "SEND_START", id: s0.activeId, text: "   " }), s0);
  assert.equal(chatReducer(s0, { type: "SEND_START", id: s0.activeId, text: "" }), s0);
});

test("updates are immutable: previous state objects are never modified, untouched chats keep identity", () => {
  const ids = idFactory();
  const s0 = createInitialState(ids);
  const idA = s0.activeId;
  const idB = ids();
  const s1 = chatReducer(s0, { type: "NEW_CHAT", id: idB });
  const snapshot = JSON.stringify(s1);
  const s2 = chatReducer(s1, { type: "SEND_START", id: idB, text: "hello" });
  assert.equal(JSON.stringify(s1), snapshot);
  assert.notEqual(s2.chats, s1.chats);
  assert.notEqual(s2.chats[idB], s1.chats[idB]);
  assert.equal(s2.chats[idA], s1.chats[idA]);
});

test("NEW_CHAT ignores a duplicate or missing ID; SELECT_CHAT ignores unknown IDs", () => {
  const s0 = createInitialState(idFactory());
  assert.equal(chatReducer(s0, { type: "NEW_CHAT", id: s0.activeId }), s0);
  assert.equal(chatReducer(s0, { type: "NEW_CHAT" }), s0);
  assert.equal(chatReducer(s0, { type: "SELECT_CHAT", id: "nope" }), s0);
});

test("bonus DELETE_CHAT (local only): removes the record and activates the next chat", () => {
  const ids = idFactory();
  const s0 = createInitialState(ids);
  const idA = s0.activeId;
  const idB = ids();
  const s1 = chatReducer(s0, { type: "NEW_CHAT", id: idB });
  const s2 = chatReducer(s1, { type: "DELETE_CHAT", id: idB, replacementId: ids() });
  assert.deepEqual(s2.order, [idA]);
  assert.equal(s2.activeId, idA);
  assert.equal(s2.chats[idB], undefined);
});

test("bonus DELETE_CHAT of the last chat starts a fresh chat with the replacement ID", () => {
  const ids = idFactory();
  const s0 = createInitialState(ids);
  const fresh = ids();
  const s = chatReducer(s0, { type: "DELETE_CHAT", id: s0.activeId, replacementId: fresh });
  assert.deepEqual(s.order, [fresh]);
  assert.equal(s.activeId, fresh);
  assert.deepEqual(selectChatList(s).map((c) => c.messages.length), [0]);
});

test("bonus CLEAR_CHAT keeps the ID but empties the transcript and title", () => {
  const s0 = createInitialState(idFactory());
  const id = s0.activeId;
  const s = reduce(s0, { type: "SEND_START", id, text: "Hi" }, { type: "SEND_SUCCESS", id, response: "Hello" }, { type: "CLEAR_CHAT", id });
  assert.deepEqual(s.chats[id], { id, title: "", messages: [], error: null, loaded: true, persisted: false });
  assert.equal(s.activeId, id);
});

test("a reply for a chat that no longer exists is dropped and unlocks the UI", () => {
  const s0 = createInitialState(idFactory());
  const pending = { ...chatReducer(s0, { type: "SEND_START", id: s0.activeId, text: "x" }) };
  const s = chatReducer(pending, { type: "SEND_SUCCESS", id: "ghost", response: "?" });
  assert.equal(s.chats.ghost, undefined);
});

test("unknown actions return the same state", () => {
  const s0 = createInitialState(idFactory());
  assert.equal(chatReducer(s0, { type: "NOPE" }), s0);
});
