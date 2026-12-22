import { AIMessage } from "@langchain/core/messages";

/**
 * Stand-in for ChatGoogleGenerativeAI: `invoke(messages)` records the messages
 * it received and returns the next scripted reply as a real AIMessage that
 * also carries provider-style metadata (to prove the API never returns it).
 * A script item that is an Error is thrown instead.
 */
export function stubLlm(...replies) {
  const calls = [];
  return {
    calls,
    async invoke(messages) {
      calls.push(messages);
      const next = replies.length > 1 ? replies.shift() : replies[0];
      if (next instanceof Error) throw next;
      return new AIMessage({
        content: next,
        response_metadata: { finishReason: "STOP", safetyRatings: [{ category: "HARM_CATEGORY_HARASSMENT", probability: "NEGLIGIBLE" }] },
        usage_metadata: { input_tokens: 111, output_tokens: 222, total_tokens: 333 },
      });
    },
  };
}

/** System and human message text of one recorded call. */
export function callText(call) {
  const system = call.find((m) => m._getType?.() === "system" || m.type === "system");
  const human = call.filter((m) => m._getType?.() === "human" || m.type === "human");
  return { system: system?.content ?? "", human: human.map((m) => m.content).join("\n---\n") };
}

/** A Google-key-shaped fake, assembled at runtime so no key-like literal sits in the repository. */
export const FAKE_KEY = ["AI", "za", "Sy", "FAKE".repeat(8)].join("");

export function questionSet(n, prefix = "Explain") {
  return Array.from({ length: n }, (_, i) => `${i + 1}. ${prefix} concept number ${i + 1} of JavaScript closures and React hooks?`).join("\n");
}

export const GOOD_CONCEPTUAL_REVIEW = [
  "Score: 9/10",
  "Verdict: Correct",
  "Correctness: Accurate: a closure keeps access to its lexical scope after the outer function returns.",
  "Missing concepts: Could mention that each call creates a new closure.",
  "Reasoning: Explains why with a counter example.",
  "Improvement: Add a one-line example of using a closure for a private variable.",
].join("\n");

export const GOOD_CODING_REVIEW = [
  "Score: 5/10",
  "Verdict: Partially correct",
  "Correctness: The debounce never clears the previous timer, so every call fires.",
  "Edge cases: No handling of `this` or of arguments.",
  "Complexity: O(1) time per call, O(1) space.",
  "Missing concepts: clearTimeout.",
  "Reasoning: The approach is explained but the bug is not noticed.",
  "Improvement: Call clearTimeout(timer) before setting a new timeout.",
].join("\n");
