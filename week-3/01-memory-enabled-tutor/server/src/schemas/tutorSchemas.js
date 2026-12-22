import * as z from "zod";

/** Conversation IDs partition memory. They are NOT authentication: anyone who knows an ID can use it. */
export const CONVERSATION_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
export const MAX_PROMPT_LENGTH = 4000;

export const conversationIdSchema = z
  .string({ error: "conversationId is required and must be a string" })
  .regex(CONVERSATION_ID_PATTERN, "conversationId must be 1-100 characters: letters, digits, hyphens or underscores");

export const chatRequestSchema = z.object(
  {
    conversationId: conversationIdSchema,
    prompt: z
      .string({ error: "prompt is required and must be a string" })
      .trim()
      .min(1, "prompt must not be empty or whitespace")
      .max(MAX_PROMPT_LENGTH, `prompt must be at most ${MAX_PROMPT_LENGTH} characters`),
  },
  { error: "Request body must be a JSON object" }
);

export const conversationParamsSchema = z.object({
  id: z
    .string({ error: "id is required" })
    .regex(CONVERSATION_ID_PATTERN, "id must be 1-100 characters: letters, digits, hyphens or underscores"),
});
