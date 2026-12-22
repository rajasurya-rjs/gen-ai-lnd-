/**
 * Stage 1 - stateless. Nothing is remembered: every model input is
 * [system, current user] only, so follow-up questions have no context.
 * Kept as a selectable stage (MEMORY_MODE=stateless) for the comparison.
 */
export function createStatelessMemory() {
  return {
    mode: "stateless",
    getHistory() {
      return [];
    },
    appendTurn() {
      // Intentionally discards the turn.
    },
    clear() {
      return { removedMessages: 0 };
    },
    stats() {
      return { conversations: 0, messages: 0 };
    },
  };
}
