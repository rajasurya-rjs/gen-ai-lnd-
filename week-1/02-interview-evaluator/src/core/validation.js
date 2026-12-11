import { ValidationError } from "./errors.js";

/** Turns zod issues into `{ field, message }` pairs that are easy to read in a 400 response. */
export function formatIssues(issues) {
  return issues.map((issue) => ({
    field: issue.path.length ? issue.path.join(".") : "body",
    message: issue.message,
  }));
}

/** Parses `input` with a zod schema or throws a ValidationError (HTTP 400). */
export function parseOrThrow(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ValidationError("Invalid request body", formatIssues(result.error.issues));
  }
  return result.data;
}

/**
 * Wraps untrusted text in a labelled block for the prompt. Any copy of the
 * block's own tags inside the text is neutralised so user input cannot "close"
 * the block early and pose as instructions.
 */
export function dataBlock(tag, text) {
  const neutralised = String(text).replace(new RegExp(`</?\\s*${tag}\\s*>`, "gi"), "[tag removed]");
  return `<${tag}>\n${neutralised}\n</${tag}>`;
}
