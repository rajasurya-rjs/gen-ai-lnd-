import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { UpstreamError } from "../core/errors.js";
import { buildReviewMessages, REVISION_REMINDER_INTRO } from "../prompts/reviewPrompt.js";
import { checkDraft, normaliseDraft } from "./draftCheck.js";

/** Text of an AIMessage (content may be a string or an array of content blocks). */
export function aiMessageText(message) {
  if (!message) return "";
  if (typeof message.content === "string") return message.content;
  if (Array.isArray(message.content)) {
    return message.content.filter((b) => b?.type === "text").map((b) => b.text ?? "").join("");
  }
  return typeof message.text === "string" ? message.text : "";
}

/**
 * Reusable LLM service for draft reviews. It only TALKS to the model; it never
 * reads or writes MongoDB. Flow: build [system(rules + rubric), human(submission
 * data)] -> llm.invoke -> normalise -> deterministic post-check -> (one retry
 * with the problem list) -> text, or UpstreamError (502).
 */
export function createReviewGenerator({ llm, logger, timeoutMs = 60000, modelName = "unknown" }) {
  const invoke = async (messages, attempt) => {
    logger.info(`[llm] invoke purpose=review-draft model=${modelName} attempt=${attempt} messages=${messages.length}`);
    let message;
    try {
      message = await llm.invoke(messages, { signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      throw new UpstreamError("llm.invoke failed", { cause: err });
    }
    const text = normaliseDraft(aiMessageText(message));
    logger.info(`[llm] result purpose=review-draft attempt=${attempt} chars=${text.length}`);
    return text;
  };

  return {
    modelName,
    /** Returns { draftFeedback, attempts, messages } or throws UpstreamError. */
    async generate({ rubric, submission }) {
      const hasCode = Boolean(submission.codeExcerpt && submission.codeExcerpt.trim());
      const messages = buildReviewMessages({ rubric, submission });

      let text = await invoke(messages, 1);
      let check = checkDraft(text, { rubric, hasCode });
      let attempts = 1;

      if (!check.ok) {
        logger.warn(`[review] draft failed post-check (${check.problems.join("; ")}); retrying once`);
        const reminder = `${REVISION_REMINDER_INTRO}\n\nProblems:\n${check.problems.map((p) => `- ${p}`).join("\n")}`;
        text = await invoke([...messages, new AIMessage(text || "(empty)"), new HumanMessage(reminder)], 2);
        check = checkDraft(text, { rubric, hasCode });
        attempts = 2;
      }
      if (!text) throw new UpstreamError("model returned an empty draft twice");
      if (!check.ok) throw new UpstreamError(`draft still failed the post-check after one retry: ${check.problems.join("; ")}`);

      return { draftFeedback: text, attempts };
    },
  };
}
