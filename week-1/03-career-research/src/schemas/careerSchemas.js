import * as z from "zod";

const requiredText = (field, max) =>
  z
    .string({ error: `${field} is required and must be a string` })
    .trim()
    .min(1, `${field} must not be empty`)
    .max(max, `${field} must be at most ${max} characters`);

export const careerRequestSchema = z.object(
  {
    targetRole: requiredText("targetRole", 100),
    currentSkills: z
      .array(
        z.string({ error: "each skill must be a string" }).trim().min(1, "skills must not be empty strings").max(60, "each skill must be at most 60 characters"),
        { error: "currentSkills is required and must be an array of strings (it may be empty)" }
      )
      .max(40, "currentSkills may contain at most 40 skills")
      // drop case-insensitive duplicates, keep first spelling
      .transform((skills) => skills.filter((s, i) => skills.findIndex((t) => t.toLowerCase() === s.toLowerCase()) === i)),
    experienceLevel: requiredText("experienceLevel", 50),
    location: requiredText("location", 100),
    // Bonus: roadmap length in whole weeks (default 4).
    weeksAvailable: z
      .number({ error: "weeksAvailable must be a whole number of weeks" })
      .int("weeksAvailable must be a whole number of weeks")
      .min(1, "weeksAvailable must be at least 1")
      .max(24, "weeksAvailable must be at most 24")
      .optional(),
  },
  { error: "Request body must be a JSON object" }
);
