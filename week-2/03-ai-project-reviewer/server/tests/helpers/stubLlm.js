import { AIMessage } from "@langchain/core/messages";

/**
 * Stand-in for ChatGoogleGenerativeAI: `invoke(messages)` records the messages
 * it received and returns the next scripted reply as a real AIMessage. A reply
 * may be a string, an Error (thrown, like a provider failure) or a function
 * `(messages) => string`. The last reply repeats once the script runs out.
 */
export function stubLlm(...replies) {
  const calls = [];
  return {
    calls,
    async invoke(messages) {
      calls.push(messages);
      let next = replies.length > 1 ? replies.shift() : replies[0];
      if (typeof next === "function") next = next(messages);
      if (next instanceof Error) throw next;
      return new AIMessage({ content: next });
    },
  };
}

/** A draft that passes the post-check for the given rubric. */
export function goodDraft(rubric, { insufficient = false, overview = "The submission supplied a summary and a code excerpt." } = {}) {
  const blocks = rubric.criteria.map((c) =>
    [
      `Criterion: ${c.name}`,
      `Observations: The code excerpt shows taskSchema.safeParse(req.body) relevant to ${c.name.toLowerCase()}.`,
      insufficient
        ? `Missing evidence: Insufficient evidence: no code was supplied to verify ${c.name.toLowerCase()}.`
        : "Missing evidence: None",
      "Suggested improvements: Add a test that covers this criterion.",
    ].join("\n")
  );
  return [
    `Overview: ${overview}`,
    "",
    blocks.join("\n\n"),
    "",
    "Reviewer note: This draft is based only on the submitted summary and code excerpt; no code was executed and no repository was inspected.",
  ].join("\n");
}
