import * as z from "zod";
import { nonBlankString, objectIdString } from "../core/validation.js";
import { EXPERIENCE_LEVELS, MAX_TOPICS } from "../models/InterviewProfile.js";
import { RUBRICS } from "../models/AnswerReview.js";

/** POST /api/profiles. Topics are trimmed and de-duplicated (case-insensitive). */
export const createProfileSchema = z.object(
  {
    role: nonBlankString("role", 80),
    experienceLevel: z.enum(EXPERIENCE_LEVELS, { error: `experienceLevel must be one of: ${EXPERIENCE_LEVELS.join(", ")}` }),
    topics: z
      .array(nonBlankString("topic", 40), { error: "topics must be an array of strings" })
      .min(1, "topics must contain at least one topic")
      .transform((topics) => topics.filter((t, i) => topics.findIndex((u) => u.toLowerCase() === t.toLowerCase()) === i))
      .refine((topics) => topics.length <= MAX_TOPICS, `topics may contain at most ${MAX_TOPICS} topics`),
  },
  { error: "Request body must be a JSON object" }
);

/** POST /api/practice/generate. questionCount must be a JSON integer 1-10 (no strings, no decimals). */
export const generatePracticeSchema = z.object(
  {
    profileId: objectIdString("profileId"),
    questionCount: z
      .number({ error: "questionCount is required and must be an integer from 1 to 10" })
      .int("questionCount must be an integer from 1 to 10")
      .min(1, "questionCount must be an integer from 1 to 10")
      .max(10, "questionCount must be an integer from 1 to 10"),
  },
  { error: "Request body must be a JSON object" }
);

/** POST /api/practice/review. The rubric selector is the bonus; it defaults to conceptual. */
export const reviewAnswerSchema = z.object(
  {
    profileId: objectIdString("profileId"),
    question: nonBlankString("question", 1000),
    answer: nonBlankString("answer", 6000),
    rubric: z.enum(RUBRICS, { error: `rubric must be one of: ${RUBRICS.join(", ")}` }).default("conceptual"),
  },
  { error: "Request body must be a JSON object" }
);
