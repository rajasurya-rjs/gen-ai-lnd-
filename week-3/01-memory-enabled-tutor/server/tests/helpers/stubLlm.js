import { AIMessage } from "@langchain/core/messages";
import { roleOf } from "../../src/prompts/tutorPrompt.js";

/**
 * Stand-in for ChatGoogleGenerativeAI: `invoke(messages)` records exactly what
 * the model would have received and returns the next scripted reply as a real
 * AIMessage (or throws, if the script item is an Error). A function reply is
 * called with the received messages, so a stub can "answer from history".
 */
export function stubLlm(...replies) {
  const calls = [];
  return {
    calls,
    /** Received inputs as plain { role, content } records (easy to assert on). */
    inputs() {
      return calls.map((messages) => messages.map((m) => ({ role: roleOf(m), content: m.content })));
    },
    lastInput() {
      return this.inputs().at(-1);
    },
    async invoke(messages) {
      calls.push(messages);
      const next = replies.length > 1 ? replies.shift() : replies[0];
      if (next instanceof Error) throw next;
      const content = typeof next === "function" ? next(messages) : next;
      return new AIMessage({ content });
    },
  };
}

/** A stub that answers "which language" questions by scanning the history it was given, like a model would. */
export function recallingStub() {
  return stubLlm((messages) => {
    const history = messages.slice(1, -1).map((m) => String(m.content)).join(" ");
    const match = history.match(/preferred language is (\w+)/i);
    return match ? `You prefer ${match[1]}.` : "I do not have that earlier context in this conversation.";
  });
}
