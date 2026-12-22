// API helper tests with an injected fetch (no network, no backend).
import test from "node:test";
import assert from "node:assert/strict";
import { ChatApiError, clearServerConversation, sendChatMessage } from "../src/api.js";
import { splitCodeBlocks } from "../src/state/format.js";

const jsonResponse = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function recordingFetch(response) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined });
    if (response instanceof Error) throw response;
    return response;
  };
  return { calls, fetchImpl };
}

test("sendChatMessage posts { conversationId, prompt } to /api/tutor/chat and returns the reply", async () => {
  const { calls, fetchImpl } = recordingFetch(jsonResponse(200, { conversationId: "id-a", response: "Hello" }));
  const reply = await sendChatMessage({ conversationId: "id-a", prompt: "Hi" }, fetchImpl);
  assert.equal(reply, "Hello");
  assert.equal(calls[0].url, "/api/tutor/chat");
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(calls[0].body, { conversationId: "id-a", prompt: "Hi" });
});

test("HTTP 502 becomes an error carrying the server message and status", async () => {
  const { fetchImpl } = recordingFetch(jsonResponse(502, { error: "AI service failed to produce a response. Please try again later." }));
  await assert.rejects(
    () => sendChatMessage({ conversationId: "id-a", prompt: "Hi" }, fetchImpl),
    (err) => err instanceof ChatApiError && err.status === 502 && /AI service failed.*\(HTTP 502\)/.test(err.message)
  );
});

test("non-JSON error bodies and network failures still produce readable errors", async () => {
  const html = new Response("<html>Bad gateway</html>", { status: 500 });
  await assert.rejects(() => sendChatMessage({ conversationId: "a", prompt: "x" }, recordingFetch(html).fetchImpl), /Request failed \(HTTP 500\)/);
  await assert.rejects(
    () => sendChatMessage({ conversationId: "a", prompt: "x" }, recordingFetch(new TypeError("fetch failed")).fetchImpl),
    (err) => err.status === 0 && /Could not reach the tutor backend/.test(err.message)
  );
});

test("a 200 for a different conversation ID or with an empty response is rejected, not displayed", async () => {
  const other = jsonResponse(200, { conversationId: "id-b", response: "Hello" });
  await assert.rejects(() => sendChatMessage({ conversationId: "id-a", prompt: "Hi" }, recordingFetch(other).fetchImpl), /unexpected response/);
  const empty = jsonResponse(200, { conversationId: "id-a", response: "  " });
  await assert.rejects(() => sendChatMessage({ conversationId: "id-a", prompt: "Hi" }, recordingFetch(empty).fetchImpl), /unexpected response/);
});

test("clearServerConversation sends DELETE with the selected ID and expects 204", async () => {
  const { calls, fetchImpl } = recordingFetch(new Response(null, { status: 204 }));
  await clearServerConversation("id-a", fetchImpl);
  assert.equal(calls[0].url, "/api/tutor/conversations/id-a");
  assert.equal(calls[0].init.method, "DELETE");
  await assert.rejects(() => clearServerConversation("bad", recordingFetch(jsonResponse(400, { error: "Invalid conversation ID" })).fetchImpl), /Invalid conversation ID \(HTTP 400\)/);
});

test("splitCodeBlocks separates fenced code from text", () => {
  assert.deepEqual(splitCodeBlocks("Intro\n```js\nconst a = 1;\n```\nOutro"), [
    { type: "text", text: "Intro" },
    { type: "code", text: "const a = 1;" },
    { type: "text", text: "Outro" },
  ]);
  assert.deepEqual(splitCodeBlocks("plain"), [{ type: "text", text: "plain" }]);
});
