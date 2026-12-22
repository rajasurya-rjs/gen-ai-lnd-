// API tests for the final stage (MEMORY_MODE=map), one block per acceptance-test row of the brief.
import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { TUTOR_SYSTEM_PROMPT } from "../src/prompts/tutorPrompt.js";
import { chat, clear, createMemoryLogger, request } from "./helpers/http.js";
import { recallingStub, stubLlm } from "./helpers/stubLlm.js";

const JS = "My preferred language is JavaScript.";
const PY = "My preferred language is Python.";
const WHICH = "Which programming language do I prefer?";

const makeApp = (llm, extra = {}) => createApp({ llm, logger: createMemoryLogger(), memoryMode: "map", ...extra });
const roles = (input) => input.map((m) => m.role);

test("200 returns exactly { conversationId, response }", async () => {
  const app = makeApp(stubLlm("Closures keep access to outer variables."));
  const res = await chat(app, "chat-1", "I am a beginner learning closures. Explain with a small example.");
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { conversationId: "chat-1", response: "Closures keep access to outer variables." });
});

test("model input = system prompt + history + current prompt, chronological; current prompt exactly once", async () => {
  const llm = stubLlm("first answer", "second answer");
  const app = makeApp(llm);
  await chat(app, "chat-a", JS);
  await chat(app, "chat-a", WHICH);

  const [first, second] = llm.inputs();
  assert.deepEqual(roles(first), ["system", "user"]);
  assert.deepEqual(roles(second), ["system", "user", "assistant", "user"]);
  assert.equal(second[0].content, TUTOR_SYSTEM_PROMPT);
  assert.deepEqual(second.slice(1).map((m) => m.content), [JS, "first answer", WHICH]);
  // System prompt is separate: exactly one system message, and it never contains user text.
  assert.equal(second.filter((m) => m.role === "system").length, 1);
  assert.ok(!second[0].content.includes("JavaScript."));
  // Current prompt appears once (not duplicated by storing it before generation).
  assert.equal(second.filter((m) => m.content === WHICH).length, 1);
});

test("acceptance: chat A recalls JavaScript", async () => {
  const llm = recallingStub();
  const app = makeApp(llm);
  await chat(app, "chat-a", JS);
  const res = await chat(app, "chat-a", WHICH);
  assert.equal(res.body.response, "You prefer JavaScript.");
});

test("acceptance: chat B recalls Python and never receives A's messages", async () => {
  const llm = recallingStub();
  const app = makeApp(llm);
  await chat(app, "chat-a", JS);
  await chat(app, "chat-b", PY);
  const res = await chat(app, "chat-b", WHICH);
  assert.equal(res.body.response, "You prefer Python.");
  const seenByB = JSON.stringify(llm.lastInput());
  assert.ok(!seenByB.includes("JavaScript"), "chat B's model input must not contain chat A's messages");
});

test("acceptance: 'simplify the previous example' receives the previous assistant message", async () => {
  const example = "function makeCounter() { let n = 0; return () => ++n; }";
  const llm = stubLlm(example, "A simpler version: ...");
  const app = makeApp(llm);
  await chat(app, "chat-a", "Show me a closure example in JavaScript.");
  await chat(app, "chat-a", "Simplify the previous example.");
  const input = llm.lastInput();
  assert.deepEqual(roles(input), ["system", "user", "assistant", "user"]);
  assert.equal(input[2].content, example);
});

test("acceptance: DELETE clears chat A (204) and the next A request has empty previous history", async () => {
  const llm = recallingStub();
  const app = makeApp(llm);
  await chat(app, "chat-a", JS);
  const del = await clear(app, "chat-a");
  assert.equal(del.status, 204);
  assert.equal(del.text, "");
  const res = await chat(app, "chat-a", WHICH);
  assert.deepEqual(roles(llm.lastInput()), ["system", "user"]);
  assert.equal(res.body.response, "I do not have that earlier context in this conversation.");
});

test("acceptance: chat B after clearing A keeps its history", async () => {
  const llm = recallingStub();
  const app = makeApp(llm);
  await chat(app, "chat-a", JS);
  await chat(app, "chat-b", PY);
  await clear(app, "chat-a");
  const res = await chat(app, "chat-b", WHICH);
  assert.deepEqual(roles(llm.lastInput()), ["system", "user", "assistant", "user"]);
  assert.equal(res.body.response, "You prefer Python.");
});

test("acceptance: restart backend (new app instance) -> all Map histories are gone", async () => {
  const llm = recallingStub();
  const before = makeApp(llm);
  await chat(before, "chat-a", JS);
  await chat(before, "chat-b", PY);
  assert.deepEqual(before.locals.memory.stats(), { conversations: 2, messages: 4 });

  const afterRestart = makeApp(llm); // what server.js builds on a fresh start
  assert.deepEqual(afterRestart.locals.memory.stats(), { conversations: 0, messages: 0 });
  const res = await chat(afterRestart, "chat-b", WHICH);
  assert.deepEqual(roles(llm.lastInput()), ["system", "user"]);
  assert.equal(res.body.response, "I do not have that earlier context in this conversation.");
});

test("acceptance: model failure -> 502 and the successful-turn history is unchanged", async () => {
  const llm = stubLlm("Noted: JavaScript.", new Error("503 Service Unavailable"), "You prefer JavaScript.");
  const logger = createMemoryLogger();
  const app = makeApp(llm, { logger });
  await chat(app, "chat-a", JS);
  const before = app.locals.memory.getHistory("chat-a");

  const failed = await chat(app, "chat-a", "This prompt fails at the provider.");
  assert.equal(failed.status, 502);
  assert.deepEqual(failed.body, { error: "AI service failed to produce a response. Please try again later." });
  assert.deepEqual(app.locals.memory.getHistory("chat-a"), before);
  assert.ok(logger.lines.some((l) => l.includes("turn NOT stored (provider failure) conversation=chat-a history=2 unchanged")));

  // The next successful turn sees only the earlier successful turn, not the failed prompt.
  await chat(app, "chat-a", WHICH);
  const input = llm.lastInput();
  assert.deepEqual(roles(input), ["system", "user", "assistant", "user"]);
  assert.ok(!JSON.stringify(input).includes("fails at the provider"));
});

test("model timeout -> 502 even if the provider ignores the abort signal; nothing stored", async () => {
  const hanging = { calls: 0, invoke: () => new Promise(() => {}) };
  const app = makeApp(hanging, { timeoutMs: 50 });
  const res = await chat(app, "chat-a", JS);
  assert.equal(res.status, 502);
  assert.deepEqual(app.locals.memory.stats(), { conversations: 0, messages: 0 });
});

test("empty model answer -> 502 and nothing stored", async () => {
  const app = makeApp(stubLlm("   "));
  const res = await chat(app, "chat-a", JS);
  assert.equal(res.status, 502);
  assert.deepEqual(app.locals.memory.stats(), { conversations: 0, messages: 0 });
});

test("a failure on a brand-new ID does not create an entry", async () => {
  const app = makeApp(stubLlm(new Error("timeout")));
  await chat(app, "chat-new", JS);
  assert.equal(app.locals.memory.has("chat-new"), false);
});

for (const [name, body, field] of [
  ["missing conversationId", { prompt: "Hi" }, "conversationId"],
  ["missing prompt", { conversationId: "chat-a" }, "prompt"],
  ["empty prompt", { conversationId: "chat-a", prompt: "" }, "prompt"],
  ["whitespace-only prompt", { conversationId: "chat-a", prompt: "   \n " }, "prompt"],
  ["ID with a space and slash", { conversationId: "chat a/1", prompt: "Hi" }, "conversationId"],
  ["empty ID", { conversationId: "", prompt: "Hi" }, "conversationId"],
  ["101-character ID", { conversationId: "a".repeat(101), prompt: "Hi" }, "conversationId"],
  ["numeric ID", { conversationId: 42, prompt: "Hi" }, "conversationId"],
  ["prompt over 4000 characters", { conversationId: "chat-a", prompt: "x".repeat(4001) }, "prompt"],
]) {
  test(`400 (${name}) and the model is never called`, async () => {
    const llm = stubLlm("unused");
    const app = makeApp(llm);
    const res = await request(app, { path: "/api/tutor/chat", body });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, "Invalid request body");
    assert.ok(res.body.details.some((d) => d.field === field), JSON.stringify(res.body));
    assert.equal(llm.calls.length, 0);
    assert.deepEqual(app.locals.memory.stats(), { conversations: 0, messages: 0 });
  });
}

test("100-character ID with letters, digits, hyphen and underscore is accepted", async () => {
  const id = ("Ab9_-".repeat(20)).slice(0, 100);
  const res = await chat(makeApp(stubLlm("ok")), id, "Hi");
  assert.equal(res.status, 200);
  assert.equal(res.body.conversationId, id);
});

test("prompt is trimmed before it is sent and stored", async () => {
  const llm = stubLlm("ok");
  const app = makeApp(llm);
  await chat(app, "chat-a", "   Explain closures.  ");
  assert.equal(llm.lastInput().at(-1).content, "Explain closures.");
  assert.equal(app.locals.memory.getHistory("chat-a")[0].content, "Explain closures.");
});

test("DELETE with an invalid ID -> 400; unknown valid ID -> 204", async () => {
  const app = makeApp(stubLlm("ok"));
  const bad = await clear(app, "bad%20id");
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, "Invalid conversation ID");
  assert.equal((await clear(app, "never-used")).status, 204);
});

test("malformed JSON -> 400, non-object body -> 400, unknown route -> 404", async () => {
  const app = makeApp(stubLlm("ok"));
  const malformed = await request(app, { path: "/api/tutor/chat", rawBody: '{"conversationId": "a",' });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.error, "Malformed JSON in request body");
  const notObject = await request(app, { path: "/api/tutor/chat", rawBody: '"just a string"' });
  assert.equal(notObject.status, 400);
  const unknown = await request(app, { method: "GET", path: "/api/nope" });
  assert.equal(unknown.status, 404);
});

test("trace log shows the role sequence and count, never message text", async () => {
  const logger = createMemoryLogger();
  const app = makeApp(stubLlm("Noted.", "JavaScript."), { logger });
  await chat(app, "chat-a", JS);
  await chat(app, "chat-a", WHICH);
  const traces = logger.lines.filter((l) => l.includes("[llm] input"));
  assert.match(traces[0], /mode=map conversation=chat-a messages=2 history=0 roles=system,user$/);
  assert.match(traces[1], /messages=4 history=2 roles=system,user,assistant,user$/);
  assert.ok(!logger.lines.join("\n").includes("JavaScript"), "prompts must not be logged unless previews are enabled");
});

test("optional preview logging (synthetic data only) shows truncated messages but not the system prompt", async () => {
  const logger = createMemoryLogger();
  const app = makeApp(stubLlm("Noted."), { logger, logInputPreview: true });
  await chat(app, "chat-a", JS);
  const text = logger.lines.join("\n");
  assert.ok(text.includes(`"${JS}"`));
  assert.ok(text.includes("(tutor system prompt,"));
  assert.ok(!text.includes("You are CodeTutor"));
});

test("health reports the selected memory mode", async () => {
  const res = await request(makeApp(stubLlm("ok")), { method: "GET", path: "/health" });
  assert.deepEqual(res.body, { status: "ok", memoryMode: "map" });
});
