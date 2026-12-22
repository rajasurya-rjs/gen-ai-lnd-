import * as z from "zod";
import { LIMITS } from "../models/limits.js";

/** Required, trimmed, non-blank string with a maximum length and readable messages. */
const text = (field, max) =>
  z
    .string({ error: `${field} is required and must be a string` })
    .trim()
    .min(1, `${field} must not be empty or whitespace`)
    .max(max, `${field} must be at most ${max} characters`);

const objectId = (field) =>
  z
    .string({ error: `${field} is required and must be a string` })
    .regex(/^[0-9a-fA-F]{24}$/, `${field} must be a 24-character hex ObjectId`);

export const criterionSchema = z.object({
  name: text("criterion name", LIMITS.criterionName),
  description: text("criterion description", LIMITS.criterionDescription),
});

export const createRubricSchema = z
  .object({
    title: text("title", LIMITS.rubricTitle),
    criteria: z
      .array(criterionSchema, { error: "criteria is required and must be an array" })
      .min(1, "criteria must contain at least one criterion")
      .max(LIMITS.criteriaMax, `criteria must contain at most ${LIMITS.criteriaMax} items`)
      .refine(
        (list) => new Set(list.map((c) => c.name.toLowerCase())).size === list.length,
        "criterion names must be unique"
      ),
    assignmentInstructions: text("assignmentInstructions", LIMITS.assignmentInstructions),
  })
  .strict();

export const createSubmissionSchema = z
  .object({
    rubricId: objectId("rubricId"),
    projectName: text("projectName", LIMITS.projectName),
    summary: text("summary", LIMITS.summary),
    // Optional: omitted, null or blank all mean "no code supplied".
    codeExcerpt: z
      .string({ error: "codeExcerpt must be a string" })
      .max(LIMITS.codeExcerpt, `codeExcerpt must be at most ${LIMITS.codeExcerpt} characters`)
      .nullish()
      .transform((v) => (v && v.trim() ? v.replace(/\s+$/, "") : "")),
  })
  .strict();

export const approveReviewSchema = z
  .object({
    finalFeedback: text("finalFeedback", LIMITS.finalFeedback),
  })
  .strict();
