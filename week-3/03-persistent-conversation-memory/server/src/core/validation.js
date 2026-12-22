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
