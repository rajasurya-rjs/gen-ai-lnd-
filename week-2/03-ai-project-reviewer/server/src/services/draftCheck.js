import { INSUFFICIENT_EVIDENCE } from "../prompts/reviewPrompt.js";

/**
 * Deterministic post-check of a generated draft. JavaScript cannot judge
 * whether feedback is GOOD, but it can reject drafts that break hard rules:
 *   - empty output
 *   - a rubric criterion is not covered (by its exact name on a "Criterion:" line)
 *   - the per-criterion labels are missing
 *   - first-person claims of running/testing code or inspecting a repository
 *   - a grade/score line (grading is the instructor's decision)
 *   - a summary-only submission whose draft never says "Insufficient evidence"
 * The generator retries once with the problem list; a second failure is a 502.
 */

/** First-person execution / repository-inspection claims. The model never ran or opened anything. */
export const FORBIDDEN_CLAIMS = Object.freeze([
  {
    label: "claims to have run, tested or executed code",
    pattern: /\bI(?:'ve|\s+have|\s+had)?\s+(?:also\s+)?(?:ran|run|re-ran|executed|tested|compiled|debugged|benchmarked)\b/i,
  },
  { label: "claims to have run the code or tests", pattern: /\b(?:after|upon)\s+running\s+(?:the|your|their)\s+(?:code|tests?|test suite|project|app(?:lication)?|server)\b/i },
  { label: "claims to have run the code or tests", pattern: /\bwhen\s+I\s+(?:ran|run|executed|tested)\b/i },
  {
    label: "claims to have inspected a repository",
    pattern: /\bI(?:'ve|\s+have)?\s+(?:cloned|inspected|browsed|opened|visited|checked out|looked (?:at|through|into))\s+(?:the|your|their|this)\s+(?:repo|repository|github|codebase|project files|deployment)\b/i,
  },
  { label: "assigns a grade or score", pattern: /^\s*(?:overall\s+|final\s+|suggested\s+)?(?:grade|score|marks?|rating|points)\s*:/im },
  {
    label: "assigns a grade or score",
    pattern: /\bI\s+(?:would\s+)?(?:give|award|assign|grade)\s+(?:this|the\s+(?:student|submission|project)|it)\b[^.\n]{0,40}?(?:\d+\s*\/\s*\d+|\bfull marks\b|\bmarks?\b|\bgrade\b|\bscore\b|\bpoints\b)/i,
  },
]);

/** Strips markdown decoration Gemini sometimes adds despite "plain text". */
export function normaliseDraft(text) {
  return String(text ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^(\s*)\*\s+/gm, "$1- ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Returns { ok, problems[] } for a normalised draft. */
export function checkDraft(text, { rubric, hasCode }) {
  const problems = [];
  if (!text || !text.trim()) return { ok: false, problems: ["the draft is empty"] };

  for (const { name } of rubric.criteria) {
    const line = new RegExp(`^\\s*Criterion(?:\\s*\\d+)?\\s*[:\\-]\\s*(?:\\d+[.)]\\s*)?${escapeRegExp(name)}(?!\\w)`, "im");
    if (!line.test(text)) problems.push(`criterion "${name}" is missing a "Criterion: ${name}" block`);
  }

  const count = (re) => (text.match(re) ?? []).length;
  const need = rubric.criteria.length;
  for (const [label, re] of [
    ["Observations:", /^\s*Observations?\s*:/gim],
    ["Missing evidence:", /^\s*Missing evidence\s*:/gim],
    ["Suggested improvements:", /^\s*Suggested improvements?\s*:/gim],
  ]) {
    if (count(re) < need) problems.push(`expected a "${label}" line for each of the ${need} criteria`);
  }

  const seen = new Set();
  for (const { label, pattern } of FORBIDDEN_CLAIMS) {
    const match = text.match(pattern);
    if (match && !seen.has(label)) {
      seen.add(label);
      problems.push(`the draft ${label} ("${match[0].trim().slice(0, 80)}")`);
    }
  }

  if (!hasCode && !new RegExp(INSUFFICIENT_EVIDENCE, "i").test(text)) {
    problems.push(`no code excerpt was supplied, but the draft never states "${INSUFFICIENT_EVIDENCE}" for criteria that need code`);
  }

  return { ok: problems.length === 0, problems };
}
