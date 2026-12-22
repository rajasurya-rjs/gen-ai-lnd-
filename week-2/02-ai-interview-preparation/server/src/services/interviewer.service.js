import { UpstreamError } from "../core/errors.js";
import { checkQuestionSet, formatQuestionSet } from "../core/questionText.js";
import { buildQuestionMessages, buildQuestionRetryMessages } from "../prompts/interviewerPrompt.js";

/**
 * Interviewer AI service: turns a SAVED profile into exactly `questionCount`
 * questions. The count is checked in code; a wrong count gets one retry with a
 * correction, and if it is still wrong the request fails with 502 (nothing is
 * saved) rather than storing a set with the wrong number of questions.
 */
export function createInterviewerService({ llmService, logger }) {
  return {
    async generateQuestions(profile, questionCount) {
      const messages = buildQuestionMessages(profile, questionCount);
      let text = await llmService.complete({ purpose: "generate-questions", messages });
      let check = checkQuestionSet(text, questionCount);

      if (!check.ok) {
        logger.warn(`[interviewer] output rejected (${check.problems.join("; ")}); retrying once`);
        text = await llmService.complete({
          purpose: "generate-questions-retry",
          messages: buildQuestionRetryMessages(messages, text, questionCount, check.problems),
        });
        check = checkQuestionSet(text, questionCount);
      }
      if (!check.ok) throw new UpstreamError(`question set still invalid after retry: ${check.problems.join("; ")}`);
      if (check.preamble.length) logger.info(`[interviewer] dropped ${check.preamble.length} preamble line(s)`);

      return { questionsText: formatQuestionSet(check.questions), questions: check.questions };
    },
  };
}
