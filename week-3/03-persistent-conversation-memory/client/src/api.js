/**
 * API client for the Assignment 03 server (reached through the Vite proxy at /api).
 * `fetchImpl` is injectable so node:test can exercise the error handling without a browser.
 */
export class ChatApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ChatApiError";
    this.status = status;
  }
}

const UNREACHABLE = "Could not reach the tutor server. Is it running on port 4303?";

async function readJson(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

async function call(fetchImpl, url, init) {
  try {
    return await fetchImpl(url, init);
  } catch {
    throw new ChatApiError(UNREACHABLE, 0);
  }
}

/** POST /api/tutor/chat with the SELECTED conversation's ID. Resolves to the reply text. */
export async function sendChatMessage({ conversationId, prompt }, fetchImpl = globalThis.fetch) {
  const res = await call(fetchImpl, "/api/tutor/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ conversationId, prompt }),
  });
  const data = await readJson(res);
  if (!res.ok) throw new ChatApiError(`${data?.error ?? "Request failed"} (HTTP ${res.status})`, res.status);
  if (data?.conversationId !== conversationId || typeof data?.response !== "string" || !data.response.trim()) {
    throw new ChatApiError("The server returned an unexpected response, so no answer is shown.", res.status);
  }
  return data.response;
}

/** GET /api/conversations -> [{ id, title, updatedAt }] most recently updated first. */
export async function listConversations(fetchImpl = globalThis.fetch) {
  const res = await call(fetchImpl, "/api/conversations", { method: "GET" });
  const data = await readJson(res);
  if (!res.ok) throw new ChatApiError(`${data?.error ?? "Could not load saved conversations"} (HTTP ${res.status})`, res.status);
  if (!Array.isArray(data)) throw new ChatApiError("Unexpected conversation list from the server.", res.status);
  return data;
}

/** GET /api/conversations/:id/messages -> [{ role, content }] chronological. */
export async function getConversationMessages(conversationId, fetchImpl = globalThis.fetch) {
  const res = await call(fetchImpl, `/api/conversations/${encodeURIComponent(conversationId)}/messages`, { method: "GET" });
  const data = await readJson(res);
  if (!res.ok) throw new ChatApiError(`${data?.error ?? "Could not load this conversation"} (HTTP ${res.status})`, res.status);
  if (data?.conversationId !== conversationId || !Array.isArray(data?.messages)) {
    throw new ChatApiError("Unexpected messages response from the server.", res.status);
  }
  return data.messages;
}

/** DELETE /api/tutor/conversations/:id removes the conversation and its messages from MongoDB. */
export async function clearServerConversation(conversationId, fetchImpl = globalThis.fetch) {
  const res = await call(fetchImpl, `/api/tutor/conversations/${encodeURIComponent(conversationId)}`, { method: "DELETE" });
  if (res.status !== 204) {
    const data = await readJson(res);
    throw new ChatApiError(`${data?.error ?? "Delete failed"} (HTTP ${res.status})`, res.status);
  }
}
