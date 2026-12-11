import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { UpstreamError } from "../core/errors.js";
import { buildEvaluationMessages, FORMAT_REMINDER } from "../prompts/evaluationPrompt.js";
import { checkEvaluation, normaliseEvaluation } from "./evaluationFormat.js";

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
 * Evaluates an interview answer with a single `llm.invoke()` (no agent: this
 * task needs judgement, not external tools). If the output misses the required
 * format it retries once with a reminder; if it is still unusable -> 502.
 */
export function createEvaluationService({ llm, logger, timeoutMs }) {
  const invoke = async (messages) => {
    let message;
    try {
      message = await llm.invoke(messages, { signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      throw new UpstreamError("LangChain llm.invoke failed", { cause: err });
    }
    return normaliseEvaluation(aiMessageText(message));
  };

  return {
    async evaluate(input) {
      const messages = buildEvaluationMessages(input);
      let text = await invoke(messages);
      let check = checkEvaluation(text);

      if (!check.ok) {
        logger.warn(`[evaluate] output failed format check (missing: ${check.missing.join(", ") || "none"}, score: ${check.score}); retrying once`);
        text = await invoke([...messages, new AIMessage(text || "(empty)"), new HumanMessage(FORMAT_REMINDER)]);
        check = checkEvaluation(text);
      }
      if (!text) throw new UpstreamError("model returned an empty evaluation");
      if (!check.ok) throw new UpstreamError(`model output still invalid after retry (missing: ${check.missing.join(", ")})`);

      logger.info(`[evaluate] topic="${input.topic}" difficulty="${input.difficulty}" score=${check.score}/10${input.referenceAnswer ? " (with reference answer)" : ""}`);
      return text;
    },
  };
}
