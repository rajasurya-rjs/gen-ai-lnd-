import { SECTION_LABELS, VERDICTS } from "../prompts/evaluationPrompt.js";

/** Removes markdown emphasis/headings the model sometimes adds, keeping the text. */
export function normaliseEvaluation(text) {
  return String(text)
    .replace(/\*\*/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/^[-*]\s+(?=(Score|Verdict|Strengths|Missing concepts|Improved answer|Follow-up):)/gim, "")
    .trim();
}

/**
 * The rubric's score bands (same table as the system prompt and the README):
 * 9-10 Correct, 6-8 Mostly correct, 3-5 Partially correct, 1-2 Incorrect, 0 Irrelevant.
 */
export function verdictForScore(score) {
  if (score >= 9) return "Correct";
  if (score >= 6) return "Mostly correct";
  if (score >= 3) return "Partially correct";
  if (score >= 1) return "Incorrect";
  return "Irrelevant";
}

const MISCONCEPTION = /\bMisconception\s*:/i;

/** The verdict line's value mapped to its canonical spelling, or null if it is not a rubric verdict. */
function readVerdict(text) {
  const match = /^Verdict\s*:\s*(.+)$/im.exec(text);
  if (!match) return { raw: null, verdict: null };
  const raw = match[1].trim().replace(/[.\s]+$/, "");
  const verdict = VERDICTS.find((v) => v.toLowerCase() === raw.toLowerCase()) ?? null;
  return { raw, verdict };
}

/**
 * Deterministic check of the model output.
 * - structure: all six labels present and a score between 0 and 10;
 * - consistency: the verdict is one of the rubric verdicts and matches the
 *   score band, and an "Incorrect" verdict states the misconception
 *   ("Misconception: ...") so the candidate learns what they got wrong.
 * Returns `{ ok, structureOk, score, verdict, expectedVerdict, missing, problems }`.
 */
export function checkEvaluation(text) {
  const missing = SECTION_LABELS.filter((label) => !new RegExp(`^${label}\\s*:`, "im").test(text));
  const match = /^Score\s*:\s*(\d+(?:\.\d+)?)\s*\/\s*10\b/im.exec(text);
  const score = match ? Number(match[1]) : null;
  const scoreOk = score !== null && score >= 0 && score <= 10;
  const structureOk = missing.length === 0 && scoreOk;

  const { raw, verdict } = readVerdict(text);
  const expectedVerdict = scoreOk ? verdictForScore(score) : null;
  const problems = [];
  if (structureOk) {
    if (!verdict) {
      problems.push(`verdict "${raw}" is not one of: ${VERDICTS.join(" | ")}`);
    } else if (verdict !== expectedVerdict) {
      problems.push(`verdict "${verdict}" does not match score ${score}/10 (the rubric band for ${score} is "${expectedVerdict}")`);
    }
    if ((verdict === "Incorrect" || expectedVerdict === "Incorrect") && !MISCONCEPTION.test(text)) {
      problems.push('an "Incorrect" evaluation must state the misconception in Missing concepts, starting with "Misconception:"');
    }
  }
  return { ok: structureOk && problems.length === 0, structureOk, score, verdict, expectedVerdict, missing, problems };
}

/** Rewrites the Verdict line so it matches the score band (used only after the retry still disagreed). */
export function alignVerdictWithScore(text, score) {
  return String(text).replace(/^Verdict\s*:.*$/im, `Verdict: ${verdictForScore(score)}`);
}
