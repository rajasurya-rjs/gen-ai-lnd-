import { RUBRIC_DEFINITIONS, VERDICTS } from "../prompts/evaluatorPrompt.js";
import { stripMarkdown } from "./questionText.js";

const ALL_LABELS = [...new Set(Object.values(RUBRIC_DEFINITIONS).flatMap((d) => d.sections))];
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LABEL_LINE = new RegExp(`^\\s*(?:[-*•]\\s*)?(${ALL_LABELS.map(escape).join("|")})\\s*:\\s*(.*)$`, "i");

/**
 * Parses the evaluator's labelled lines into { label -> text }. A line that
 * does not start with a known label continues the previous section.
 */
export function parseEvaluation(text) {
  const sections = new Map();
  let current = null;
  for (const raw of stripMarkdown(text).split("\n")) {
    const line = raw.trimEnd();
    const match = LABEL_LINE.exec(line);
    if (match) {
      current = ALL_LABELS.find((l) => l.toLowerCase() === match[1].toLowerCase());
      sections.set(current, match[2].trim());
    } else if (current && line.trim()) {
      sections.set(current, `${sections.get(current)}\n${line.trim()}`.trim());
    }
  }
  return sections;
}

/**
 * Deterministic output contract for one rubric: every section present and
 * non-empty, an integer score 0-10, and a verdict from the allowed list.
 * Returns the normalised feedback text plus the parsed score and verdict.
 */
export function checkEvaluation(text, rubric) {
  const required = RUBRIC_DEFINITIONS[rubric].sections;
  const sections = parseEvaluation(text);
  const problems = [];

  const missing = required.filter((label) => !sections.get(label));
  if (missing.length) problems.push(`missing sections: ${missing.join(", ")}`);

  const scoreMatch = /^(\d{1,2})(?:\s*\/\s*10)?\b/.exec(sections.get("Score") ?? "");
  const score = scoreMatch ? Number(scoreMatch[1]) : null;
  if (score === null || score < 0 || score > 10) problems.push("score is not an integer from 0 to 10");

  const verdictText = (sections.get("Verdict") ?? "").toLowerCase();
  // Longest first so "Partially correct" is not read as "Correct".
  const verdict = [...VERDICTS].sort((a, b) => b.length - a.length).find((v) => verdictText.startsWith(v.toLowerCase())) ?? null;
  if (!verdict) problems.push(`verdict is not one of: ${VERDICTS.join(", ")}`);

  const normalised = required
    .filter((label) => sections.get(label))
    .map((label) => {
      if (label === "Score" && score !== null) return `Score: ${score}/10`;
      if (label === "Verdict" && verdict) return `Verdict: ${verdict}`;
      return `${label}: ${sections.get(label)}`;
    })
    .join("\n");

  return { ok: problems.length === 0, problems, score, verdict, feedback: normalised };
}
