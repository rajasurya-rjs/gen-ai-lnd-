import { AIMessage } from "@langchain/core/messages";

/**
 * Stand-in for ChatGoogleGenerativeAI: `invoke(messages)` returns the next
 * scripted reply as a real AIMessage. A script item may be a string, an Error
 * (thrown), or a function `(messages) => string`. The last item repeats.
 * Every call's messages are recorded in `calls`.
 */
export function stubLlm(...replies) {
  const calls = [];
  return {
    calls,
    async invoke(messages) {
      calls.push(messages);
      const next = replies.length > 1 ? replies.shift() : replies[0];
      if (next instanceof Error) throw next;
      const content = typeof next === "function" ? next(messages) : next;
      // { content, response_metadata } objects pass through (e.g. finishReason: "MAX_TOKENS").
      if (content && typeof content === "object" && !Array.isArray(content)) return new AIMessage(content);
      return new AIMessage({ content });
    },
  };
}

/** A well-formed plain-text plan with one "Day N (date) - h" heading per day. */
export function planText({ startDate = "2026-12-22", days = 5, hoursPerDay = 1.5, label = "" } = {}) {
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const lines = [];
  for (let i = 0; i < days; i++) {
    const date = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
    lines.push(`Day ${i + 1} (${date}) - ${hoursPerDay} h${label}`);
    lines.push(`- ${Math.round(hoursPerDay * 60) - 30} min: learn and practice topic ${i + 1}`);
    lines.push("- 30 min: revision and self-check");
    lines.push("");
  }
  lines.push(`Total: ${Math.round(days * hoursPerDay * 100) / 100} h of ${Math.round(days * hoursPerDay * 100) / 100} h available`);
  return lines.join("\n");
}

/** Stub reply that fits whatever window the prompt describes (reads days, start date and daily hours from it). */
export function fittingPlan(messages) {
  const text = humanText(messages);
  const window = text.match(/Study window: (\d+) day\(s\), (\d{4}-\d{2}-\d{2})/);
  const hours = text.match(/Daily study time: ([\d.]+) h/);
  return planText({ days: Number(window[1]), startDate: window[2], hoursPerDay: Number(hours[1]) });
}

/** Text of the human (last) message of a recorded call. */
export function humanText(call) {
  const last = call[call.length - 1];
  return typeof last.content === "string" ? last.content : JSON.stringify(last.content);
}
