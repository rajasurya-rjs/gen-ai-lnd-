/**
 * Stage 3 - conversation memory as a Map keyed by conversation ID.
 *
 *   Map<conversationId, Array<{ role: "user" | "assistant", content: string }>>
 *
 * Design decisions:
 * - Unseen IDs return an EMPTY history and do not create a Map entry (reading
 *   never allocates; an entry appears only after the first successful turn).
 * - Callers always get copies, so code that assembles model input cannot
 *   mutate stored history by accident.
 * - A turn (user + assistant) is appended as one unit, only after the model
 *   produced a non-empty answer, so the current prompt is never in the stored
 *   history while the model is being called.
 * - The Map lives in this service instance, i.e. in process RAM: restarting the
 *   backend (or creating a new instance) starts with an empty Map.
 */
export function createMemoryService() {
  /** @type {Map<string, Array<{role: string, content: string}>>} */
  const conversations = new Map();

  const copy = (messages) => messages.map((m) => ({ role: m.role, content: m.content }));

  const service = {
    mode: "map",

    // Thin, explicit wrappers around the Map API reviewed in class: get / has / set / delete.
    has(conversationId) {
      return conversations.has(conversationId);
    },
    get(conversationId) {
      return conversations.has(conversationId) ? copy(conversations.get(conversationId)) : [];
    },
    set(conversationId, messages) {
      conversations.set(conversationId, copy(messages));
    },
    delete(conversationId) {
      return conversations.delete(conversationId);
    },

    /** History for one conversation, oldest first. Unseen ID -> []. */
    getHistory(conversationId) {
      return service.get(conversationId);
    },

    /** Store one successful turn. Both messages or nothing. */
    appendTurn(conversationId, userText, assistantText) {
      const existing = conversations.get(conversationId) ?? [];
      conversations.set(conversationId, [
        ...existing,
        { role: "user", content: userText },
        { role: "assistant", content: assistantText },
      ]);
    },

    /** Remove one conversation. Other conversations are untouched. */
    clear(conversationId) {
      const removedMessages = conversations.get(conversationId)?.length ?? 0;
      conversations.delete(conversationId);
      return { removedMessages };
    },

    stats() {
      let messages = 0;
      for (const list of conversations.values()) messages += list.length;
      return { conversations: conversations.size, messages };
    },
  };
  return service;
}
