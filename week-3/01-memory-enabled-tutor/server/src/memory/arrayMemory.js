/**
 * Stage 2 - ONE module-level array (intermediate exercise, deliberately unsafe).
 *
 * Every request, whatever its conversationId, reads and appends to the same
 * array. That gives the model "memory", but:
 *   - conversation B sees conversation A's messages (shared-history leak);
 *   - there is no way to clear one conversation: clearing wipes everyone;
 *   - the array grows for as long as the process runs.
 * Stage 3 (memoryService.js, a Map keyed by conversation ID) fixes the first two.
 */
const sharedHistory = [];

export function createArrayMemory({ logger } = {}) {
  return {
    mode: "array",
    // The conversation ID is accepted but ignored - that is the bug being demonstrated.
    getHistory(_conversationId) {
      return sharedHistory.map((m) => ({ ...m }));
    },
    appendTurn(_conversationId, userText, assistantText) {
      sharedHistory.push({ role: "user", content: userText }, { role: "assistant", content: assistantText });
    },
    clear(conversationId) {
      const removedMessages = sharedHistory.length;
      sharedHistory.length = 0;
      logger?.warn(
        `[memory] mode=array cannot clear only conversation=${conversationId}: the single array has no partition, so ALL ${removedMessages} messages of every conversation were cleared`
      );
      return { removedMessages };
    },
    stats() {
      return { conversations: sharedHistory.length ? 1 : 0, messages: sharedHistory.length };
    },
  };
}

/** Test helper: the array lives at module level, so tests reset it explicitly. */
export function resetSharedArrayForTests() {
  sharedHistory.length = 0;
}
