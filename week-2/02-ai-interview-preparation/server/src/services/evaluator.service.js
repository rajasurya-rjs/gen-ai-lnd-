import { UpstreamError } from "../core/errors.js";
import { checkEvaluation } from "../core/evaluationText.js";
import { buildEvaluationMessages, buildEvaluationRetryMessages } from "../prompts/evaluatorPrompt.js";

/**
 * Answer-evaluator AI service (separate system prompt from the interviewer).
 * The output must contain every section of the chosen rubric, a 0-10 score
 * and an allowed verdict; otherwise one retry, then 502 with nothing saved.
 */
export function createEvaluatorService({ llmService, logger }) {
  return {
    async reviewAnswer({ profile, question, answer, rubric }) {
      const messages = buildEvaluationMessages({ profile, question, answer, rubric });
      let text = await llmService.complete({ purpose: `evaluate-answer:${rubric}`, messages });
      let check = checkEvaluation(text, rubric);

      if (!check.ok) {
        logger.warn(`[evaluator] output rejected (${check.problems.join("; ")}); retrying once`);
        text = await llmService.complete({
          purpose: `evaluate-answer:${rubric}-retry`,
          messages: buildEvaluationRetryMessages(messages, text, rubric, check.problems),
        });
        check = checkEvaluation(text, rubric);
      }
      if (!check.ok) throw new UpstreamError(`evaluation still invalid after retry: ${check.problems.join("; ")}`);

      logger.info(`[evaluator] rubric=${rubric} score=${check.score}/10 verdict="${check.verdict}"`);
      return { feedback: check.feedback, score: check.score, verdict: check.verdict };
    },
  };
}
