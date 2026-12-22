// POST /api/plans/confirm (and the bonus duplicate-confirmation guard) against an in-memory MongoDB.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { startServer, createMemoryLogger } from "./helpers/http.js";
import { stubLlm, fittingPlan } from "./helpers/stubLlm.js";
import { startTestDb, reactGoal, utcDay, StudyPlan } from "./helpers/db.js";

const START = new Date("2026-12-22T10:00:00Z");
const clock = { now: START };
let db;
let llm;
let logger;
let api;

before(async () => {
  db = await startTestDb();
  llm = stubLlm(fittingPlan);
  logger = createMemoryLogger();
  api = await startServer(createApp({ llm, logger, now: () => clock.now }));
});
after(async () => {
  await api.close();
  await db.stop();
});
beforeEach(async () => {
  await db.clear();
  clock.now = START;
  llm.calls.length = 0;
});

async function previewFor(goal) {
  const res = await api.post("/api/plans/preview", { goalId: String(goal._id) });
  assert.equal(res.status, 200, res.text);
  return res.body;
}

const confirmBody = (p, overrides = {}) => ({
  goalId: p.goalId,
  goalVersion: p.goalVersion,
  generatedPlan: p.generatedPlan,
  ...overrides,
});

test("acceptance: confirm preview -> 201, exactly one saved plan with the correct goalId and source ai; no model call", async () => {
  const goal = await reactGoal(START);
  const preview = await previewFor(goal);
  const callsAfterPreview = llm.calls.length;
  assert.equal(await StudyPlan.countDocuments(), 0);

  const res = await api.post("/api/plans/confirm", confirmBody(preview));

  assert.equal(res.status, 201, res.text);
  assert.equal(res.body.goalId, String(goal._id));
  assert.equal(res.body.source, "ai");
  assert.equal(res.body.generatedPlan, preview.generatedPlan);
  assert.equal(res.body.title, "AI Study Plan: React");
  assert.deepEqual(res.body.tasks, []);
  assert.equal(llm.calls.length, callsAfterPreview, "confirm must not call Gemini again");

  const saved = await StudyPlan.find().lean();
  assert.equal(saved.length, 1);
  assert.equal(String(saved[0].goalId), String(goal._id));
  assert.equal(saved[0].source, "ai");
  assert.equal(saved[0].goalVersion.toISOString(), preview.goalVersion);
  assert.ok(logger.lines.some((l) => l.includes(`[db] StudyPlan.create id=${saved[0]._id} goalId=${goal._id} source=ai`)));
});

test("the student-edited draft is what gets saved (student-approved text, not re-verified model output)", async () => {
  const goal = await reactGoal(START);
  const preview = await previewFor(goal);
  const edited = preview.generatedPlan.replace("Day 3", "Day 3 (moved Redux practice here)");
  const res = await api.post("/api/plans/confirm", confirmBody(preview, { generatedPlan: `  ${edited}\n` }));
  assert.equal(res.status, 201);
  assert.equal(res.body.generatedPlan, edited, "surrounding whitespace is trimmed, edits kept");
});

test("acceptance: goal edited after preview -> 409 stale preview, nothing saved; a fresh preview then confirms", async () => {
  const goal = await reactGoal(START);
  const preview = await previewFor(goal);
  await new Promise((r) => setTimeout(r, 5)); // make sure updatedAt moves on
  const edit = await api.patch(`/api/goals/${goal._id}`, { hoursPerDay: 2 });
  assert.equal(edit.status, 200);
  assert.notEqual(edit.body.updatedAt, preview.goalVersion);

  const stale = await api.post("/api/plans/confirm", confirmBody(preview));
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, "STALE_PREVIEW");
  assert.match(stale.body.error, /edited after the preview.*new preview/);
  assert.equal(await StudyPlan.countDocuments(), 0);

  const fresh = await previewFor(goal);
  assert.equal(fresh.availableHours, 10); // 5 days x 2 h from the edited DB goal
  const ok = await api.post("/api/plans/confirm", confirmBody(fresh));
  assert.equal(ok.status, 201);
  assert.equal(await StudyPlan.countDocuments(), 1);
});

test("blank or whitespace text -> 400; over 50,000 characters -> 400; exactly 50,000 -> 201", async () => {
  const goal = await reactGoal(START);
  const preview = await previewFor(goal);
  for (const generatedPlan of ["", "   \n\t ", "x".repeat(50001)]) {
    const res = await api.post("/api/plans/confirm", confirmBody(preview, { generatedPlan }));
    assert.equal(res.status, 400, `length ${generatedPlan.length}`);
    assert.equal(res.body.details[0].field, "generatedPlan");
  }
  assert.equal(await StudyPlan.countDocuments(), 0);
  const max = await api.post("/api/plans/confirm", confirmBody(preview, { generatedPlan: "x".repeat(50000) }));
  assert.equal(max.status, 201);
  assert.equal(max.body.generatedPlan.length, 50000);
});

test("malformed confirm input -> 400 (bad goalVersion, missing fields, non-string plan, unknown fields)", async () => {
  const goal = await reactGoal(START);
  const preview = await previewFor(goal);
  const bad = [
    confirmBody(preview, { goalVersion: "yesterday" }),
    confirmBody(preview, { goalVersion: undefined }),
    confirmBody(preview, { generatedPlan: 123 }),
    confirmBody(preview, { previewId: "not-a-uuid" }),
    confirmBody(preview, { hoursPerDay: 8 }),
    { goalId: preview.goalId },
  ];
  for (const body of bad) {
    const res = await api.post("/api/plans/confirm", body);
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 80));
  }
  assert.equal(await StudyPlan.countDocuments(), 0);
});

test("invalid ID -> 400, unknown ID -> 404 on confirm", async () => {
  const goal = await reactGoal(START);
  const preview = await previewFor(goal);
  const invalid = await api.post("/api/plans/confirm", confirmBody(preview, { goalId: "not-an-id" }));
  assert.equal(invalid.status, 400);
  const unknown = await api.post("/api/plans/confirm", confirmBody(preview, { goalId: "64b7f0c2a1b2c3d4e5f60718" }));
  assert.equal(unknown.status, 404);
  assert.equal(await StudyPlan.countDocuments(), 0);
});

test("date is revalidated on confirm: deadline passed since preview -> 400; window shrank -> 409", async () => {
  const goal = await reactGoal(START, { deadline: utcDay(START, 0) }); // deadline today
  const preview = await previewFor(goal);
  clock.now = new Date("2026-12-23T09:00:00Z"); // next day: deadline now in the past
  const passed = await api.post("/api/plans/confirm", confirmBody(preview, { days: preview.days }));
  assert.equal(passed.status, 400);
  assert.equal(passed.body.code, "DEADLINE_PASSED");

  clock.now = START;
  const goal5 = await reactGoal(START, { subject: "React 5-day" });
  const preview5 = await previewFor(goal5);
  clock.now = new Date("2026-12-23T09:00:00Z"); // one day later: only 4 days remain
  const shrank = await api.post("/api/plans/confirm", confirmBody(preview5, { days: preview5.days }));
  assert.equal(shrank.status, 409);
  assert.match(shrank.body.error, /5 day\(s\) then, 4 now/);
  assert.equal(await StudyPlan.countDocuments(), 0);
});

test("database error while saving -> 500, nothing saved, no model call", async (t) => {
  const goal = await reactGoal(START);
  const preview = await previewFor(goal);
  const calls = llm.calls.length;
  t.mock.method(StudyPlan, "create", async () => {
    const err = new Error("not primary");
    err.name = "MongoServerError";
    throw err;
  });
  const res = await api.post("/api/plans/confirm", confirmBody(preview));
  assert.equal(res.status, 500);
  assert.match(res.body.error, /Database error/);
  t.mock.restoreAll();
  assert.equal(await StudyPlan.countDocuments(), 0);
  assert.equal(llm.calls.length, calls);
});

test("bonus: confirming the same preview twice returns the same plan (200 Idempotent-Replay), one document", async () => {
  const goal = await reactGoal(START);
  const preview = await previewFor(goal);
  const body = confirmBody(preview, { previewId: preview.previewId, days: preview.days });

  const first = await api.post("/api/plans/confirm", body);
  const second = await api.post("/api/plans/confirm", body);

  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  assert.equal(second.headers.get("idempotent-replay"), "true");
  assert.equal(second.body._id, first.body._id);
  assert.equal(await StudyPlan.countDocuments(), 1);
});

test("bonus: five concurrent confirms of one preview (double-click race) save exactly one plan", async () => {
  const goal = await reactGoal(START);
  const preview = await previewFor(goal);
  const body = confirmBody(preview, { previewId: preview.previewId });
  const results = await Promise.all(Array.from({ length: 5 }, () => api.post("/api/plans/confirm", body)));
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [200, 200, 200, 200, 201]);
  assert.equal(new Set(results.map((r) => r.body._id)).size, 1);
  assert.equal(await StudyPlan.countDocuments(), 1);
});

test("bonus: reusing a preview id for different text -> 409; a new preview can be saved as a second plan", async () => {
  const goal = await reactGoal(START);
  const preview = await previewFor(goal);
  const ok = await api.post("/api/plans/confirm", confirmBody(preview, { previewId: preview.previewId }));
  assert.equal(ok.status, 201);
  const reuse = await api.post("/api/plans/confirm", confirmBody(preview, { previewId: preview.previewId, generatedPlan: "Different text" }));
  assert.equal(reuse.status, 409);
  assert.equal(reuse.body.code, "PREVIEW_ALREADY_USED");

  const another = await previewFor(goal);
  const second = await api.post("/api/plans/confirm", confirmBody(another, { previewId: another.previewId }));
  assert.equal(second.status, 201);
  assert.equal(await StudyPlan.countDocuments(), 2);
});

test("saved AI plans show up in GET /api/plans with the goal subject", async () => {
  const goal = await reactGoal(START);
  const preview = await previewFor(goal);
  await api.post("/api/plans/confirm", confirmBody(preview));
  const list = await api.get("/api/plans");
  assert.equal(list.status, 200);
  assert.equal(list.body.length, 1);
  assert.equal(list.body[0].goalId.subject, "React");
  assert.equal(list.body[0].source, "ai");
});
