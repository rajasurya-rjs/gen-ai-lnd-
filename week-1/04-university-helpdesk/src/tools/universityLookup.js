import { universityInformation } from "../data/universityInformation.js";

/**
 * Common ways people name each topic. Matching stays deterministic: the LLM
 * picks a topic string, this code decides whether it maps to a record.
 */
const TOPIC_ALIASES = Object.freeze({
  attendance: ["attendance", "attendance requirement", "minimum attendance", "attendance policy"],
  examination: ["examination", "examinations", "exam", "exams", "end term", "end term exam", "end term exams", "end term examinations", "exam schedule", "exam dates"],
  fees: ["fees", "fee", "fee payment", "semester fee", "semester fees", "fee deadline", "tuition", "tuition fee"],
  library: ["library", "library hours", "library timings", "library timing"],
  assignments: ["assignments", "assignment", "late submission", "late submissions", "assignment penalty", "submission penalty"],
  scholarship: ["scholarship", "scholarships", "merit scholarship", "scholarship eligibility"],
});

/** lower-case, hyphens/underscores to spaces, drop punctuation, collapse whitespace */
export function normaliseTopic(topic) {
  return String(topic)
    .toLowerCase()
    .replace(/[-_]/g, " ")
    .replace(/[^a-z0-9% ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveTopic(normalised) {
  // 1) exact alias match
  for (const [topic, aliases] of Object.entries(TOPIC_ALIASES)) {
    if (aliases.includes(normalised)) return topic;
  }
  // 2) a known alias appears as whole words inside the input, e.g. "library opening hours"
  const padded = ` ${normalised} `;
  for (const [topic, aliases] of Object.entries(TOPIC_ALIASES)) {
    if (aliases.some((alias) => padded.includes(` ${alias} `))) return topic;
  }
  return null;
}

export const availableTopics = () => universityInformation.map((r) => r.topic);

/**
 * Looks up one topic. Returns the stored record or an explicit not-found
 * result; it never fabricates information.
 */
export function getUniversityInformation(topic, data = universityInformation) {
  const normalised = normaliseTopic(topic);
  const resolved = normalised ? resolveTopic(normalised) : null;
  const record = resolved ? data.find((r) => r.topic === resolved) : undefined;

  if (!record) {
    return {
      found: false,
      requestedTopic: topic,
      message: "No information is available for this topic in the university database.",
      availableTopics: data.map((r) => r.topic),
    };
  }
  return { found: true, topic: record.topic, information: record.information };
}
