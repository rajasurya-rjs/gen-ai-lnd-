import { SECTION_LABELS } from "../prompts/evaluationPrompt.js";

/** Removes markdown emphasis/headings the model sometimes adds, keeping the text. */
export function normaliseEvaluation(text) {
  return String(text)
    .replace(/\*\*/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/^[-*]\s+(?=(Score|Verdict|Strengths|Missing concepts|Improved answer|Follow-up):)/gim, "")
    .trim();
}

/**
 * Deterministic check of the model output: all six labels present and a score
 * between 0 and 10. Returns `{ ok, score, missing }`.
 */
export function checkEvaluation(text) {
  const missing = SECTION_LABELS.filter((label) => !new RegExp(`^${label}\\s*:`, "im").test(text));
  const match = /^Score\s*:\s*(\d+(?:\.\d+)?)\s*\/\s*10\b/im.exec(text);
  const score = match ? Number(match[1]) : null;
  const scoreOk = score !== null && score >= 0 && score <= 10;
  return { ok: missing.length === 0 && scoreOk, score, missing };
}
