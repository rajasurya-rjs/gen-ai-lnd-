import { AIMessage } from "@langchain/core/messages";

/**
 * Stand-in for ChatGoogle: `invoke(messages)` returns the next scripted reply
 * as a real AIMessage (or throws, if the script item is an Error).
 */
export function stubLlm(...replies) {
  const calls = [];
  return {
    calls,
    async invoke(messages) {
      calls.push(messages);
      const next = replies.length > 1 ? replies.shift() : replies[0];
      if (next instanceof Error) throw next;
      return new AIMessage({ content: next });
    },
  };
}

export const GOOD_EVALUATION = [
  "Score: 4/10",
  "Verdict: Partially correct",
  "Strengths: You identified nested functions.",
  "Missing concepts: Lexical scope and retained access to outer variables after the outer function returns.",
  "Improved answer: A closure is a function bundled with its lexical environment, so it keeps access to outer variables even after the outer function has returned.",
  "Follow-up: Can you describe a practical use case of closures?",
].join("\n");
