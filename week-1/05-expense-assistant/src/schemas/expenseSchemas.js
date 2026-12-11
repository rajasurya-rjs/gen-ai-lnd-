import * as z from "zod";

export const chatRequestSchema = z.object(
  {
    prompt: z
      .string({ error: "prompt is required and must be a string" })
      .trim()
      .min(1, "prompt must not be empty")
      .max(2000, "prompt must be at most 2000 characters"),
    // Bonus: explicit, per-request permission for add_expense. Must be a real boolean.
    allowExpenseChanges: z.boolean({ error: "allowExpenseChanges must be true or false" }).optional().default(false),
  },
  { error: "Request body must be a JSON object" }
);
