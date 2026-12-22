/**
 * Text-length limits shared by the zod request schemas (checked first, 400)
 * and the Mongoose schemas (defence in depth at the persistence layer).
 */
export const LIMITS = Object.freeze({
  rubricTitle: 120,
  criterionName: 80,
  criterionDescription: 500,
  criteriaMax: 12,
  assignmentInstructions: 4000,
  projectName: 120,
  summary: 4000,
  codeExcerpt: 8000,
  draftFeedback: 20000,
  finalFeedback: 8000,
});

export const SUBMISSION_STATUSES = Object.freeze(["pending", "reviewed"]);
export const REVIEW_STATUSES = Object.freeze(["draft", "approved"]);
