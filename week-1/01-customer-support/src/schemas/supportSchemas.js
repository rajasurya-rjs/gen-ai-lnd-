import * as z from "zod";
import { SUPPORTED_TONES } from "../data/policies.js";

const requiredText = (field, max) =>
  z
    .string({ error: `${field} is required and must be a string` })
    .trim()
    .min(1, `${field} must not be empty`)
    .max(max, `${field} must be at most ${max} characters`);

export const supportReplyRequestSchema = z.object(
  {
    customerName: requiredText("customerName", 100),
    complaint: requiredText("complaint", 2000),
    // Case-insensitive: "Professional" and "professional" are the same tone.
    tone: z
      .string({ error: `tone is required and must be one of: ${SUPPORTED_TONES.join(", ")}` })
      .trim()
      .toLowerCase()
      .pipe(z.enum(SUPPORTED_TONES, { error: `tone must be one of: ${SUPPORTED_TONES.join(", ")}` })),
  },
  { error: "Request body must be a JSON object" }
);
