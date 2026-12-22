import { UpstreamError } from "../core/errors.js";
import { buildStudyPlannerMessages, buildBudgetCorrectionMessages } from "../prompts/PlanGenerationPrompt.js";
import { checkPlanAgainstWindow, normalisePlanText } from "../domain/planCheck.js";
import { aiMessageText } from "./llm.service.js";

/**
 * Planner service: prompt -> shared LangChain model -> plain-text plan.
 * It never touches MongoDB; saving is a separate, explicit confirm step.
 *
 * - llm.invoke() throws or times out          -> UpstreamError (502)
 * - empty answer                               -> UpstreamError (502)
 * - plan breaks the day/hour budget           -> one corrective retry, then UpstreamError (502)
 */
export function createPlannerService({ llm, logger, timeoutMs = 90000 }) {
  async function invoke(messages, purpose) {
    const started = Date.now();
    logger.info(`[llm] invoke purpose=${purpose} messages=${messages.length}`);
    let message;
    try {
      message = await llm.invoke(messages, { signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      logger.warn(`[llm] failed purpose=${purpose} after ${Date.now() - started} ms: ${err?.name ?? "Error"}`);
      // The LangChain Gemini integration raises EmptyContentError when the candidate has no content at all.
      const reason = err?.name === "EmptyContentError" ? "model returned no content" : "llm.invoke failed";
      throw new UpstreamError(`${reason} (${purpose})`, { cause: err });
    }
    const text = normalisePlanText(aiMessageText(message));
    const finishReason = message?.response_metadata?.finishReason;
    logger.info(`[llm] result purpose=${purpose} chars=${text.length} finishReason=${finishReason ?? "n/a"} ms=${Date.now() - started}`);
    if (text && /^max_tokens?$/i.test(String(finishReason ?? ""))) {
      // A plan cut off at maxOutputTokens is incomplete; retrying with the same cap would be cut off again.
      throw new UpstreamError(`plan was cut off at maxOutputTokens (finishReason=${finishReason}, ${text.length} chars)`);
    }
    return text;
  }

  return {
    /**
     * @returns {Promise<{ text: string, check: object, attempts: number }>}
     */
    async generatePlan(goal, window) {
      const messages = buildStudyPlannerMessages(goal, window);
      let text = await invoke(messages, "study-plan");
      if (!text) throw new UpstreamError("model returned an empty study plan");

      let check = checkPlanAgainstWindow(text, window);
      let attempts = 1;
      if (!check.ok) {
        logger.warn(`[plan] draft broke the budget (${check.problems.join("; ")}); retrying once`);
        text = await invoke(buildBudgetCorrectionMessages(messages, text, check.problems, window), "study-plan-retry");
        attempts = 2;
        if (!text) throw new UpstreamError("model returned an empty study plan on retry");
        check = checkPlanAgainstWindow(text, window);
        if (!check.ok) throw new UpstreamError(`plan still breaks the budget after retry: ${check.problems.join("; ")}`);
      }
      return { text, check, attempts };
    },
  };
}
