/**
 * Pure checks of a generated plan against the deterministic study window.
 *
 * The prompt asks for one heading line per day, e.g.
 *   Day 1 (2026-12-22) - 1.5 h
 * The model usually complies, but a prompt is a request, not a guarantee, so
 * this module verifies the hard limits in JavaScript: no day beyond the
 * window, no day over hoursPerDay, and no more total hours than the budget.
 */
import { roundHours } from "./studyWindow.js";

const EPSILON = 0.01;

/** Light plain-text normalisation of model output (Gemini sometimes adds markdown). */
export function normalisePlanText(text) {
  return String(text ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const DAY_HEADING = /^\s*(?:[-*]\s*)?Day\s+(\d{1,3})\b(.*)$/i;
const HOURS = /(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/i;
const MINUTES = /(\d+)\s*(?:m|min|mins|minutes)\b/i;

function headingHours(rest) {
  const h = rest.match(HOURS);
  if (h) return Number(h[1]);
  const m = rest.match(MINUTES);
  if (m) return Number(m[1]) / 60;
  return null;
}

/**
 * @param {string} text plan text (already normalised)
 * @param {{ days: number, hoursPerDay: number, availableHours: number }} window
 */
export function checkPlanAgainstWindow(text, window) {
  const headings = [];
  for (const line of String(text).split("\n")) {
    const m = line.match(DAY_HEADING);
    if (m) headings.push({ day: Number(m[1]), hours: headingHours(m[2]) });
  }

  const dayNumbers = [...new Set(headings.map((h) => h.day))].sort((a, b) => a - b);
  const allHaveHours = headings.length > 0 && headings.every((h) => h.hours !== null);
  const plannedHours = allHaveHours ? roundHours(headings.reduce((sum, h) => sum + h.hours, 0)) : null;
  const maxDay = dayNumbers.length ? dayNumbers[dayNumbers.length - 1] : 0;

  const problems = [];
  if (!headings.length) problems.push("no 'Day N' heading lines were found");
  if (maxDay > window.days) problems.push(`plan goes up to Day ${maxDay} but only ${window.days} day(s) are available`);
  if (headings.length > window.days) problems.push(`plan has ${headings.length} day headings for ${window.days} day(s)`);
  const overDay = headings.filter((h) => h.hours !== null && h.hours > window.hoursPerDay + EPSILON);
  if (overDay.length) {
    problems.push(`Day ${overDay.map((h) => h.day).join(", ")} exceed(s) the ${window.hoursPerDay} h daily limit`);
  }
  if (plannedHours !== null && plannedHours > window.availableHours + EPSILON) {
    problems.push(`planned ${plannedHours} h exceeds the ${window.availableHours} h budget`);
  }

  const missingDays = [];
  for (let d = 1; d <= window.days; d++) if (!dayNumbers.includes(d)) missingDays.push(d);

  return {
    ok: problems.length === 0,
    problems,
    dayHeadings: headings.length,
    expectedDays: window.days,
    missingDays,
    plannedHours,
    availableHours: window.availableHours,
  };
}
