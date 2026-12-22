// Pure date / budget rules: no Express, no MongoDB, no Gemini.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calculateStudyWindow,
  inclusiveUtcDays,
  MAX_PLAN_DAYS,
} from "../src/domain/studyWindow.js";
import { ValidationError } from "../src/core/errors.js";

const NOW = new Date("2026-12-22T10:00:00Z");
const day = (offset, base = NOW) =>
  new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + offset));

const rejects = (code) => (err) => err instanceof ValidationError && err.status === 400 && err.code === code;

test("acceptance: deadline four days after today at 1.5 h/day -> 5 inclusive days, 7.5 h budget", () => {
  const w = calculateStudyWindow({ deadline: day(4), hoursPerDay: 1.5, now: NOW });
  assert.equal(w.days, 5);
  assert.equal(w.availableHours, 7.5);
  assert.equal(w.startDate, "2026-12-22");
  assert.equal(w.endDate, "2026-12-26");
  assert.deepEqual(w.dates, ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"]);
});

test("acceptance: deadline today -> one-day plan with one day's hours", () => {
  const w = calculateStudyWindow({ deadline: day(0), hoursPerDay: 1.5, now: NOW });
  assert.equal(w.days, 1);
  assert.equal(w.availableHours, 1.5);
  assert.deepEqual(w.dates, ["2026-12-22"]);
});

test("acceptance: past deadline -> 400 DEADLINE_PASSED", () => {
  assert.throws(() => calculateStudyWindow({ deadline: day(-1), hoursPerDay: 1.5, now: NOW }), rejects("DEADLINE_PASSED"));
  assert.throws(() => calculateStudyWindow({ deadline: day(-30), hoursPerDay: 2, now: NOW }), rejects("DEADLINE_PASSED"));
});

test("acceptance: over 30 days -> 400 WINDOW_TOO_LONG; exactly 30 days is allowed", () => {
  assert.equal(MAX_PLAN_DAYS, 30);
  const thirty = calculateStudyWindow({ deadline: day(29), hoursPerDay: 1, now: NOW });
  assert.equal(thirty.days, 30);
  assert.equal(thirty.availableHours, 30);
  assert.throws(() => calculateStudyWindow({ deadline: day(30), hoursPerDay: 1, now: NOW }), rejects("WINDOW_TOO_LONG"));
});

test("time of day is ignored: late-evening now and a midnight deadline still count calendar days", () => {
  const lateNow = new Date("2026-12-22T23:59:59.999Z");
  assert.equal(inclusiveUtcDays(new Date("2026-12-22T00:00:00Z"), lateNow), 1);
  assert.equal(inclusiveUtcDays(new Date("2026-12-26T00:00:00Z"), lateNow), 5);
  const justAfterMidnight = new Date("2026-12-23T00:00:00.001Z");
  assert.throws(
    () => calculateStudyWindow({ deadline: new Date("2026-12-22T23:00:00Z"), hoursPerDay: 1, now: justAfterMidnight }),
    rejects("DEADLINE_PASSED"),
  );
});

test("UTC dates are used, not the server's local time zone", () => {
  // 23:30 at UTC-5 on the 26th is already the 27th in UTC.
  const w = calculateStudyWindow({ deadline: "2026-12-26T23:30:00-05:00", hoursPerDay: 1.5, now: NOW });
  assert.equal(w.endDate, "2026-12-27");
  assert.equal(w.days, 6);
});

test("month, year and leap-day boundaries", () => {
  const newYear = calculateStudyWindow({ deadline: "2027-01-02", hoursPerDay: 2, now: new Date("2026-12-30T08:00:00Z") });
  assert.equal(newYear.days, 4);
  assert.deepEqual(newYear.dates, ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  const leap = calculateStudyWindow({ deadline: "2028-03-01", hoursPerDay: 1, now: new Date("2028-02-27T12:00:00Z") });
  assert.equal(leap.days, 4); // 27, 28, 29 Feb, 1 Mar
});

test("budget is rounded to avoid floating point noise", () => {
  const w = calculateStudyWindow({ deadline: day(2), hoursPerDay: 1.3, now: NOW });
  assert.equal(w.days, 3);
  assert.equal(w.availableHours, 3.9); // 1.3 * 3 = 3.9000000000000004 without rounding
});

test("invalid hours or dates are rejected, and the clock must be injected", () => {
  assert.throws(() => calculateStudyWindow({ deadline: day(4), hoursPerDay: 0, now: NOW }), rejects("INVALID_HOURS"));
  assert.throws(() => calculateStudyWindow({ deadline: day(4), hoursPerDay: "abc", now: NOW }), rejects("INVALID_HOURS"));
  assert.throws(() => calculateStudyWindow({ deadline: "not a date", hoursPerDay: 1, now: NOW }), rejects("INVALID_DATE"));
  assert.throws(() => calculateStudyWindow({ deadline: day(4), hoursPerDay: 1 }), TypeError);
});
