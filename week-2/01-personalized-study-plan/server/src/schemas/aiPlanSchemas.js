import * as z from "zod";
import { OBJECT_ID_PATTERN } from "../core/validation.js";
import { GENERATED_PLAN_MAX_CHARS } from "../models/StudyPlan.js";
import { MAX_PLAN_DAYS } from "../domain/studyWindow.js";

const goalId = z
  .string({ error: "goalId is required and must be a string" })
  .trim()
  .regex(OBJECT_ID_PATTERN, "goalId must be a valid MongoDB ObjectId (24 hex characters)");

/**
 * POST /api/plans/preview. Only the goal id is accepted: hours, deadline and
 * topics are always read from MongoDB, so extra keys are rejected rather than
 * silently ignored (a client cannot "send" a bigger budget).
 */
export const previewSchema = z.strictObject(
  { goalId },
  { error: (issue) => (issue.code === "unrecognized_keys" ? `Only goalId is accepted; remove: ${issue.keys.join(", ")}` : "Request body must be a JSON object") },
);

/** POST /api/plans/confirm. */
export const confirmSchema = z.strictObject(
  {
    goalId,
    goalVersion: z.iso.datetime({ offset: true, error: "goalVersion must be the ISO timestamp returned by the preview" }),
    generatedPlan: z
      .string({ error: "generatedPlan is required and must be a string" })
      .trim()
      .min(1, "generatedPlan must not be empty or whitespace")
      .max(GENERATED_PLAN_MAX_CHARS, `generatedPlan must be at most ${GENERATED_PLAN_MAX_CHARS} characters`),
    previewId: z.uuid({ error: "previewId must be the UUID returned by the preview" }).optional(),
    days: z.number({ error: "days must be a number" }).int().min(1).max(MAX_PLAN_DAYS).optional(),
  },
  { error: (issue) => (issue.code === "unrecognized_keys" ? `Unknown field(s): ${issue.keys.join(", ")}` : "Request body must be a JSON object") },
);

/** POST /api/ai/chat (stateless class-3 assistant). */
export const chatSchema = z.object({
  prompt: z
    .string({ error: "prompt is required and must be a string" })
    .trim()
    .min(1, "prompt must not be empty or whitespace")
    .max(4000, "prompt must be at most 4000 characters"),
});
