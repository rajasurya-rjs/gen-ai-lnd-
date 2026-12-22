/**
 * Deterministic parsing of the interviewer's plain-text output. The model is
 * asked for "1. question" lines; this code decides whether the output really
 * contains exactly the requested number of questions.
 */

const NUMBERED_LINE = /^\s*(?:q(?:uestion)?\s*)?(\d{1,2})\s*[.):-]\s*(.+)$/i;

/** Removes markdown decoration the model sometimes adds (bold, headings, bullets before numbers). */
export function stripMarkdown(text) {
  return String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/^```[a-z]*\s*$/gim, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/^\s*[-*•]\s+(?=(?:q(?:uestion)?\s*)?\d)/gim, "")
    .trim();
}

/**
 * Splits text into numbered questions. A non-numbered line after a question is
 * treated as a continuation of it (for example a short code line); lines
 * before the first number (a preamble such as "Here are your questions:") are
 * reported in `preamble` and dropped.
 */
export function parseNumberedQuestions(text) {
  const lines = stripMarkdown(text).split("\n").map((l) => l.trim()).filter(Boolean);
  const questions = [];
  const numbers = [];
  const preamble = [];
  for (const line of lines) {
    const match = NUMBERED_LINE.exec(line);
    if (match) {
      numbers.push(Number(match[1]));
      questions.push(match[2].trim());
    } else if (questions.length) {
      questions[questions.length - 1] += ` ${line}`;
    } else {
      preamble.push(line);
    }
  }
  return { questions, numbers, preamble };
}

/**
 * Checks the parsed output against the requested count: exactly `expected`
 * questions numbered 1..expected in order, none blank, no duplicates.
 */
export function checkQuestionSet(text, expected) {
  const { questions, numbers, preamble } = parseNumberedQuestions(text);
  const problems = [];
  if (questions.length !== expected) problems.push(`expected ${expected} numbered questions, got ${questions.length}`);
  if (!numbers.every((n, i) => n === i + 1)) problems.push(`numbering is not 1..${questions.length} in order (${numbers.join(",")})`);
  if (questions.some((q) => q.length < 8)) problems.push("a question is too short to be meaningful");
  const unique = new Set(questions.map((q) => q.toLowerCase()));
  if (unique.size !== questions.length) problems.push("duplicate questions");
  return { ok: problems.length === 0, problems, questions, preamble };
}

/** Canonical stored form: one "n. question" per line, nothing else. */
export function formatQuestionSet(questions) {
  return questions.map((q, i) => `${i + 1}. ${q}`).join("\n");
}
