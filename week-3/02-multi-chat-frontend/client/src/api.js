/**
 * Tiny API client for the Assignment 01 tutor backend (reached through the Vite proxy at /api).
 * `fetchImpl` is injectable so node:test can exercise the error handling without a browser.
 */
export class ChatApiError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "ChatApiError";
    this.status = status;
  }
}

async function readJson(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/** POST /api/tutor/chat with the SELECTED conversation's ID. Resolves to the reply text. */
export async function sendChatMessage({ conversationId, prompt }, fetchImpl = globalThis.fetch) {
  let res;
  try {
    res = await fetchImpl("/api/tutor/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId, prompt }),
    });
  } catch {
    throw new ChatApiError("Could not reach the tutor backend. Is it running on port 4301?", 0);
  }
  const data = await readJson(res);
  if (!res.ok) {
    throw new ChatApiError(`${data?.error ?? "Request failed"} (HTTP ${res.status})`, res.status);
  }
  if (data?.conversationId !== conversationId || typeof data?.response !== "string" || !data.response.trim()) {
    throw new ChatApiError("The backend returned an unexpected response, so no answer is shown.", res.status);
  }
  return data.response;
}

/** Bonus: DELETE /api/tutor/conversations/:id clears that conversation's server-side RAM history. */
export async function clearServerConversation(conversationId, fetchImpl = globalThis.fetch) {
  let res;
  try {
    res = await fetchImpl(`/api/tutor/conversations/${encodeURIComponent(conversationId)}`, { method: "DELETE" });
  } catch {
    throw new ChatApiError("Could not reach the tutor backend. Is it running on port 4301?", 0);
  }
  if (res.status !== 204) {
    const data = await readJson(res);
    throw new ChatApiError(`${data?.error ?? "Clear failed"} (HTTP ${res.status})`, res.status);
  }
}
