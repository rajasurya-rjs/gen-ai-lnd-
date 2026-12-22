import { dbCall } from "../core/db.js";
import { parseOrThrow } from "../core/validation.js";
import { PracticeSet } from "../models/PracticeSet.js";
import { AnswerReview } from "../models/AnswerReview.js";
import { generatePracticeSchema, reviewAnswerSchema } from "../schemas/requestSchemas.js";
import { getProfileOrThrow } from "../services/profile.service.js";

/**
 * Practice controller. Order of every AI request:
 *   1. validate the body (400, no model call)
 *   2. load the SAVED profile from MongoDB (404 / 500, no model call)
 *   3. call the AI service (502 on provider failure or unusable output, nothing saved)
 *   4. save the successful, non-empty result (500 if the write fails)
 *   5. return the saved document (201)
 */
export function createPracticeController({ interviewerService, evaluatorService, logger }) {
  return {
    async generate(req, res) {
      const { profileId, questionCount } = parseOrThrow(generatePracticeSchema, req.body);
      const profile = await getProfileOrThrow(profileId);

      const { questionsText } = await interviewerService.generateQuestions(profile, questionCount);

      const practiceSet = await dbCall("create PracticeSet", () => PracticeSet.create({ profileId: profile._id, questionsText, questionCount }));
      logger.info(`[db] saved PracticeSet ${practiceSet._id} profile=${profile._id} level=${profile.experienceLevel} questions=${questionCount}`);
      res.status(201).json(practiceSet);
    },

    async review(req, res) {
      const { profileId, question, answer, rubric } = parseOrThrow(reviewAnswerSchema, req.body);
      const profile = await getProfileOrThrow(profileId);

      const { feedback, score, verdict } = await evaluatorService.reviewAnswer({ profile, question, answer, rubric });

      const review = await dbCall("create AnswerReview", () =>
        AnswerReview.create({ profileId: profile._id, question, answer, rubric, feedback, score, verdict })
      );
      logger.info(`[db] saved AnswerReview ${review._id} profile=${profile._id} rubric=${rubric} score=${score}/10`);
      res.status(201).json(review);
    },
  };
}
