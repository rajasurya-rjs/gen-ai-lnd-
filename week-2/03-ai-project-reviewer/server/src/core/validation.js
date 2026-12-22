import mongoose from "mongoose";
import { ValidationError } from "./errors.js";

/** Turns zod issues into `{ field, message }` pairs that are easy to read in a 400 response. */
export function formatIssues(issues) {
  return issues.map((issue) => ({
    field: issue.path.length ? issue.path.join(".") : "body",
    message: issue.message,
  }));
}

/** Parses `input` with a zod schema or throws a ValidationError (HTTP 400). */
export function parseOrThrow(schema, input, message = "Invalid request body") {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ValidationError(message, formatIssues(result.error.issues));
  }
  return result.data;
}

/**
 * A route id must be a 24-hex-character ObjectId. Checked before any database
 * query so a malformed id is a 400, never a Mongoose CastError or a 500.
 */
export function assertObjectId(value, field = "id") {
  if (typeof value !== "string" || !/^[0-9a-fA-F]{24}$/.test(value) || !mongoose.isValidObjectId(value)) {
    throw new ValidationError("Invalid id", [{ field, message: `${field} must be a 24-character hex ObjectId` }]);
  }
  return value;
}

/**
 * Wraps untrusted text in a labelled block for the prompt. Any opening or
 * closing tag of ANY prompt block inside the text is neutralised, so pasted
 * text cannot "close" its block early and pose as instructions, nor open a
 * fake block of another kind.
 */
export const PROMPT_BLOCK_TAGS = Object.freeze([
  "rubric",
  "assignment_instructions",
  "criterion",
  "project_name",
  "submission_summary",
  "code_excerpt",
]);

const TAG_PATTERN = new RegExp(`<\\s*/?\\s*(?:${PROMPT_BLOCK_TAGS.join("|")})\\b[^>]*>`, "gi");

export function neutraliseTags(text) {
  return String(text).replace(TAG_PATTERN, "[tag removed]");
}

export function dataBlock(tag, text, attributes = "") {
  const open = attributes ? `<${tag} ${attributes}>` : `<${tag}>`;
  return `${open}\n${neutraliseTags(text)}\n</${tag}>`;
}
