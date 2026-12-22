/**
 * Pure, deterministic study-window rules (no Express, no MongoDB, no Gemini).
 *
 * - Days are counted on UTC calendar dates and are inclusive of both today and
 *   the deadline: deadline = today -> 1 day, deadline = today + 4 -> 5 days.
 * - Time of day is ignored on both sides, so a goal created at 23:59 UTC and a
 *   deadline stored as midnight UTC still count whole calendar days.
 * - The budget is days x hoursPerDay, rounded to 2 decimals to avoid float noise.
 * - `now` is injected so tests (and the app factory) control the clock.
 */
import { ValidationError } from "../core/errors.js";

export const MAX_PLAN_DAYS = 30;
const MS_PER_DAY = 86_400_000;

/** Whole days since the Unix epoch for the UTC calendar date of `date`. */
export function utcDayNumber(date) {
  const d = toValidDate(date, "date");
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / MS_PER_DAY);
}

/** `YYYY-MM-DD` of a UTC day number. */
export function isoDateFromDayNumber(dayNumber) {
  return new Date(dayNumber * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Inclusive number of UTC calendar days from `now` to `deadline` (can be <= 0 for past deadlines). */
export function inclusiveUtcDays(deadline, now) {
  return utcDayNumber(deadline) - utcDayNumber(now) + 1;
}

export function roundHours(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Validates the goal's deadline window and returns the study budget.
 * Throws ValidationError (HTTP 400) for past deadlines, windows over 30 days
 * and invalid inputs, so callers can reject before any model call.
 *
 * @returns {{ days: number, hoursPerDay: number, availableHours: number,
 *             startDate: string, endDate: string, dates: string[] }}
 */
export function calculateStudyWindow({ deadline, hoursPerDay, now }) {
  if (now === undefined) throw new TypeError("calculateStudyWindow requires an explicit `now`");
  const hours = Number(hoursPerDay);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24) {
    throw new ValidationError("hoursPerDay must be a number greater than 0 and at most 24", undefined, "INVALID_HOURS");
  }

  const today = utcDayNumber(now);
  const end = utcDayNumber(deadline);
  const days = end - today + 1;

  if (days < 1) {
    throw new ValidationError(
      `The goal deadline (${isoDateFromDayNumber(end)}) has already passed (today is ${isoDateFromDayNumber(today)} UTC). Update the deadline before generating a plan.`,
      undefined,
      "DEADLINE_PASSED",
    );
  }
  if (days > MAX_PLAN_DAYS) {
    throw new ValidationError(
      `AI plans support at most ${MAX_PLAN_DAYS} days; this goal spans ${days} days (${isoDateFromDayNumber(today)} to ${isoDateFromDayNumber(end)}, inclusive).`,
      undefined,
      "WINDOW_TOO_LONG",
    );
  }

  return {
    days,
    hoursPerDay: hours,
    availableHours: roundHours(days * hours),
    startDate: isoDateFromDayNumber(today),
    endDate: isoDateFromDayNumber(end),
    dates: Array.from({ length: days }, (_, i) => isoDateFromDayNumber(today + i)),
  };
}

function toValidDate(value, label) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) throw new ValidationError(`${label} is not a valid date`, undefined, "INVALID_DATE");
  return d;
}
