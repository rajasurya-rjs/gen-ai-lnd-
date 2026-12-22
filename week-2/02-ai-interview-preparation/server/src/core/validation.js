import mongoose from "mongoose";
import * as z from "zod";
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
 * A MongoDB ObjectId as a 24-character hex string. `isObjectIdOrHexString`
 * rejects 12-character strings and numbers that `isValidObjectId` would accept.
 */
export const objectIdString = (field) =>
  z
    .string({ error: `${field} is required and must be a string` })
    .trim()
    .refine((v) => mongoose.isObjectIdOrHexString(v), `${field} must be a valid MongoDB ObjectId (24 hex characters)`);

/** A required string that must contain something other than whitespace. Returned trimmed. */
export const nonBlankString = (field, max) =>
  z
    .string({ error: `${field} is required and must be a string` })
    .trim()
    .min(1, `${field} must not be empty or whitespace`)
    .max(max, `${field} must be at most ${max} characters`);

/** Validates a route `:id` parameter (400 before any query). */
export function parseIdParam(value, field = "id") {
  return parseOrThrow(z.object({ [field]: objectIdString(field) }), { [field]: value }, "Invalid route parameter")[field];
}
