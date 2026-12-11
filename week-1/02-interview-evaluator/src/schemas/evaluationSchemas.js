import * as z from "zod";

const requiredText = (field, max) =>
  z
    .string({ error: `${field} is required and must be a string` })
    .trim()
    .min(1, `${field} must not be empty or whitespace`)
    .max(max, `${field} must be at most ${max} characters`);

export const evaluateRequestSchema = z.object(
  {
    topic: requiredText("topic", 100),
    difficulty: requiredText("difficulty", 50),
    question: requiredText("question", 1000),
    candidateAnswer: requiredText("candidateAnswer", 4000),
    // Bonus: optional interviewer-provided reference answer.
    referenceAnswer: requiredText("referenceAnswer", 4000).optional(),
  },
  { error: "Request body must be a JSON object" }
);
