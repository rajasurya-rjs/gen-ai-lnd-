import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { UpstreamError } from "../core/errors.js";
import { buildEvaluationMessages, buildRetryMessage } from "../prompts/evaluationPrompt.js";
import { alignVerdictWithScore, checkEvaluation, normaliseEvaluation } from "./evaluationFormat.js";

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
 * task needs judgement, not external tools).
 *
 * The output is checked in code (`checkEvaluation`): six labelled lines, a
 * 0-10 score, a verdict that matches the score's rubric band, and an explicit
 * "Misconception:" statement for an Incorrect answer. Any failure triggers one
 * retry that names the problems. After that retry:
 * - missing sections / no valid score / empty text -> 502 (unusable output);
 * - verdict still outside the score band -> the verdict is derived from the
 *   score (the score is the model's primary judgement; the band table is fixed);
 * - an Incorrect evaluation still without "Misconception:" is returned but
 *   logged as a warning (the feedback text is still usable).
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
        const reasons = [...check.missing.map((m) => `missing ${m}`), ...check.problems];
        logger.warn(`[evaluate] output failed check (score: ${check.score}, verdict: ${check.verdict}; ${reasons.join("; ") || "no valid score"}); retrying once`);
        text = await invoke([...messages, new AIMessage(text || "(empty)"), new HumanMessage(buildRetryMessage(check))]);
        check = checkEvaluation(text);
      }
      if (!text) throw new UpstreamError("model returned an empty evaluation");
      if (!check.structureOk) throw new UpstreamError(`model output still invalid after retry (missing: ${check.missing.join(", ")})`);

      if (check.verdict !== check.expectedVerdict) {
        logger.warn(`[evaluate] verdict "${check.verdict}" still outside the band for ${check.score}/10; normalised to "${check.expectedVerdict}"`);
        text = alignVerdictWithScore(text, check.score);
        check = checkEvaluation(text);
      }
      if (check.problems.length) logger.warn(`[evaluate] accepted with warning: ${check.problems.join("; ")}`);

      logger.info(`[evaluate] topic="${input.topic}" difficulty="${input.difficulty}" score=${check.score}/10 verdict="${check.verdict}"${input.referenceAnswer ? " (with reference answer)" : ""}`);
      return text;
    },
  };
}
