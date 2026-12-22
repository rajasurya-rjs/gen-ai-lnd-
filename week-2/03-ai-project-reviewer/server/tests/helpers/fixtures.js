import { createApp } from "../../src/app.js";
import { Rubric } from "../../src/models/Rubric.js";
import { Submission } from "../../src/models/Submission.js";
import { createMemoryLogger } from "./http.js";
import { MOCK_RUBRIC, COMPLETE_SUBMISSION, SUMMARY_ONLY_SUBMISSION, INJECTION_SUBMISSION } from "../../scripts/syntheticData.js";

export { MOCK_RUBRIC, COMPLETE_SUBMISSION, SUMMARY_ONLY_SUBMISSION, INJECTION_SUBMISSION };

export const MISSING_ID = "64b000000000000000000000"; // valid ObjectId that never exists

export function buildApp(llm, logger = createMemoryLogger()) {
  return createApp({ llm, logger, timeoutMs: 5000, modelName: "stub-model" });
}

/** Inserts the mock rubric + one submission directly through the models. */
export async function seedSubmission(data = COMPLETE_SUBMISSION) {
  const rubric = await Rubric.create(MOCK_RUBRIC);
  const submission = await Submission.create({ ...data, rubricId: rubric._id });
  return { rubric: rubric.toObject(), submission: submission.toObject() };
}
