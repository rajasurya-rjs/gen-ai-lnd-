// POST /api/plans/preview against an in-memory MongoDB with a stub LLM.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { startServer, createMemoryLogger } from "./helpers/http.js";
import { stubLlm, planText, humanText } from "./helpers/stubLlm.js";
import { startTestDb, reactGoal, utcDay, StudyGoal, StudyPlan } from "./helpers/db.js";

const NOW = new Date("2026-12-22T10:00:00Z");
let db;
let llm;
let logger;
let api;

before(async () => {
  db = await startTestDb();
});
after(async () => {
  await api?.close();
  await db.stop();
});

/** Fresh app per test so each stub's call log is isolated. */
async function setup(...replies) {
  await api?.close();
  llm = stubLlm(...replies);
  logger = createMemoryLogger();
  api = await startServer(createApp({ llm, logger, now: () => NOW }));
}

beforeEach(async () => {
  await db.clear();
});

const fivePlan = planText({ startDate: "2026-12-22", days: 5, hoursPerDay: 1.5 });

test("acceptance: React goal (today + 4, 1.5 h/day) -> 200 with 5 days, 7.5 h, goalVersion; no StudyPlan written", async () => {
  await setup(fivePlan);
  const goal = await reactGoal(NOW);
  const before = await StudyPlan.countDocuments();

  const res = await api.post("/api/plans/preview", { goalId: String(goal._id) });

  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.goalId, String(goal._id));
  assert.equal(res.body.days, 5);
  assert.equal(res.body.availableHours, 7.5);
  assert.equal(res.body.goalVersion, goal.updatedAt.toISOString());
  assert.equal(res.body.generatedPlan, fivePlan);
  assert.match(res.body.previewId, /^[0-9a-f-]{36}$/);
  assert.equal(res.body.budgetCheck.withinBudget, true);
  assert.equal(res.body.budgetCheck.plannedHours, 7.5);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(llm.calls.length, 1);
  assert.equal(await StudyPlan.countDocuments(), before, "preview must not create a StudyPlan");
  assert.ok(logger.lines.some((l) => l.includes("[llm] invoke purpose=study-plan messages=2")));
  assert.ok(logger.lines.some((l) => l.includes("(no DB write)")));
});

test("the prompt is built from the DATABASE goal (topics, proficiency, deadline, days, daily and total hours)", async () => {
  await setup(fivePlan);
  const goal = await reactGoal(NOW);
  await api.post("/api/plans/preview", { goalId: String(goal._id) });
  const prompt = humanText(llm.calls[0]);
  for (const s of ["- Hooks", "- Routing", "- Redux", "Proficiency: Beginner", "Deadline: 2026-12-26", "5 day(s)", "1.5 h per day", "Total available study time: 7.5 h"]) {
    assert.ok(prompt.includes(s), s);
  }
});

test("client-supplied hours or deadline are refused (400) and the model is not called", async () => {
  await setup(fivePlan);
  const goal = await reactGoal(NOW);
  const res = await api.post("/api/plans/preview", { goalId: String(goal._id), hoursPerDay: 10, deadline: "2027-06-01" });
  assert.equal(res.status, 400);
  assert.match(res.body.details[0].message, /Only goalId is accepted; remove: hoursPerDay, deadline/);
  assert.equal(llm.calls.length, 0);
});

test("acceptance: preview then regenerate -> two model calls, two different drafts, still no StudyPlan documents", async () => {
  await setup(fivePlan, planText({ startDate: "2026-12-22", days: 5, hoursPerDay: 1.5, label: " (regenerated)" }));
  const goal = await reactGoal(NOW);
  const first = await api.post("/api/plans/preview", { goalId: String(goal._id) });
  const second = await api.post("/api/plans/preview", { goalId: String(goal._id) });
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.notEqual(first.body.generatedPlan, second.body.generatedPlan);
  assert.notEqual(first.body.previewId, second.body.previewId);
  assert.equal(first.body.goalVersion, second.body.goalVersion);
  assert.equal(llm.calls.length, 2);
  assert.equal(await StudyPlan.countDocuments(), 0);
});

test("acceptance: deadline today -> one-day plan (days 1, budget = 1.5 h)", async () => {
  await setup(planText({ startDate: "2026-12-22", days: 1, hoursPerDay: 1.5 }));
  const goal = await reactGoal(NOW, { deadline: utcDay(NOW, 0) });
  const res = await api.post("/api/plans/preview", { goalId: String(goal._id) });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.days, 1);
  assert.equal(res.body.availableHours, 1.5);
  assert.ok(humanText(llm.calls[0]).includes("Study window: 1 day(s), 2026-12-22 to 2026-12-22"));
});

test("acceptance: past deadline -> 400, no model invocation, nothing saved", async () => {
  await setup(fivePlan);
  const goal = await reactGoal(NOW, { deadline: utcDay(NOW, -1) });
  const res = await api.post("/api/plans/preview", { goalId: String(goal._id) });
  assert.equal(res.status, 400);
  assert.equal(res.body.code, "DEADLINE_PASSED");
  assert.match(res.body.error, /already passed/);
  assert.equal(llm.calls.length, 0);
  assert.equal(await StudyPlan.countDocuments(), 0);
});

test("acceptance: over 30 days -> 400, no model invocation", async () => {
  await setup(fivePlan);
  const goal = await reactGoal(NOW, { deadline: utcDay(NOW, 30) }); // 31 inclusive days
  const res = await api.post("/api/plans/preview", { goalId: String(goal._id) });
  assert.equal(res.status, 400);
  assert.equal(res.body.code, "WINDOW_TOO_LONG");
  assert.match(res.body.error, /at most 30 days; this goal spans 31 days/);
  assert.equal(llm.calls.length, 0);
});

test("acceptance: invalid ID -> 400 and unknown ID -> 404, no model invocation", async () => {
  await setup(fivePlan);
  for (const goalId of ["abc", "123", "zzzzzzzzzzzzzzzzzzzzzzzz", "aaaaaaaaaaaa"]) {
    const res = await api.post("/api/plans/preview", { goalId });
    assert.equal(res.status, 400, goalId);
    assert.match(res.body.details[0].message, /valid MongoDB ObjectId/);
  }
  const unknown = await api.post("/api/plans/preview", { goalId: "64b7f0c2a1b2c3d4e5f60718" });
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.error, "Study goal not found");
  assert.equal(llm.calls.length, 0);
});

test("malformed input -> 400 (missing, non-string, array body, malformed JSON), no model invocation", async () => {
  await setup(fivePlan);
  const cases = [
    { body: {} },
    { body: { goalId: 42 } },
    { body: { goalId: null } },
    { body: ["64b7f0c2a1b2c3d4e5f60718"] },
    { rawBody: '{"goalId": ' },
    { rawBody: undefined, body: undefined },
  ];
  for (const c of cases) {
    const res = await api.request({ method: "POST", path: "/api/plans/preview", ...c });
    assert.equal(res.status, 400, JSON.stringify(c));
  }
  assert.equal(llm.calls.length, 0);
});

test("acceptance: empty model answer -> 502 and no saved plan", async () => {
  for (const empty of ["", "   \n  "]) {
    await setup(empty);
    const goal = await reactGoal(NOW);
    const res = await api.post("/api/plans/preview", { goalId: String(goal._id) });
    assert.equal(res.status, 502);
    assert.match(res.body.error, /No plan was saved/);
    assert.equal(await StudyPlan.countDocuments(), 0);
    await db.clear();
  }
});

test("model failure (llm.invoke throws) -> 502, generic message, no saved plan", async () => {
  const fakeKey = ["AI", "za", "Sy", "FAKE".repeat(7)].join(""); // key-shaped, built at runtime so the repo has no key-like literal
  await setup(new Error(`429 RESOURCE_EXHAUSTED key=${fakeKey}`));
  const goal = await reactGoal(NOW);
  const res = await api.post("/api/plans/preview", { goalId: String(goal._id) });
  assert.equal(res.status, 502);
  assert.ok(!res.text.includes("RESOURCE_EXHAUSTED"), "upstream details are not leaked to the client");
  assert.equal(await StudyPlan.countDocuments(), 0);
  assert.ok(logger.lines.some((l) => l.includes("[upstream]") && l.includes("[REDACTED]")), "key-shaped text is redacted in logs");
  assert.ok(!logger.lines.join("\n").includes(fakeKey));
});

test("LangChain EmptyContentError (Gemini candidate without content) -> 502, nothing saved", async () => {
  const err = new Error("No content in Gemini response");
  err.name = "EmptyContentError";
  await setup(err);
  const goal = await reactGoal(NOW);
  const res = await api.post("/api/plans/preview", { goalId: String(goal._id) });
  assert.equal(res.status, 502);
  assert.ok(logger.lines.some((l) => l.includes("model returned no content")));
  assert.equal(await StudyPlan.countDocuments(), 0);
});

test("a plan cut off at maxOutputTokens (finishReason MAX_TOKENS) -> 502 instead of an incomplete draft", async () => {
  await setup({ content: "Day 1 (2026-12-22) - 1.5 h\n- 30 min: Intro to Hoo", response_metadata: { finishReason: "MAX_TOKENS" } });
  const goal = await reactGoal(NOW);
  const res = await api.post("/api/plans/preview", { goalId: String(goal._id) });
  assert.equal(res.status, 502);
  assert.equal(llm.calls.length, 1, "no retry: the same cap would cut it off again");
  assert.ok(logger.lines.some((l) => l.includes("cut off at maxOutputTokens")));
  assert.equal(await StudyPlan.countDocuments(), 0);
});

test("plan that breaks the budget is retried once; a compliant retry is returned", async () => {
  await setup(planText({ days: 7, hoursPerDay: 3 }), fivePlan);
  const goal = await reactGoal(NOW);
  const res = await api.post("/api/plans/preview", { goalId: String(goal._id) });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.generatedPlan, fivePlan);
  assert.equal(llm.calls.length, 2);
  assert.match(humanText(llm.calls[1]), /breaks the application's hard limits/);
  assert.equal(await StudyPlan.countDocuments(), 0);
});

test("plan that still breaks the budget after the retry -> 502, nothing saved", async () => {
  await setup(planText({ days: 7, hoursPerDay: 3 }));
  const goal = await reactGoal(NOW);
  const res = await api.post("/api/plans/preview", { goalId: String(goal._id) });
  assert.equal(res.status, 502);
  assert.equal(llm.calls.length, 2);
  assert.equal(await StudyPlan.countDocuments(), 0);
});

test("database error while loading the goal -> 500, no model invocation", async (t) => {
  await setup(fivePlan);
  const goal = await reactGoal(NOW);
  t.mock.method(StudyGoal, "findById", async () => {
    const err = new Error("connection reset by peer");
    err.name = "MongoNetworkError";
    throw err;
  });
  const res = await api.post("/api/plans/preview", { goalId: String(goal._id) });
  assert.equal(res.status, 500);
  assert.match(res.body.error, /Database error/);
  assert.ok(!res.text.includes("connection reset"));
  assert.equal(llm.calls.length, 0);
});

test("the old coupled POST /api/plans/generate is retired with 410 and never calls the model", async () => {
  await setup(fivePlan);
  const goal = await reactGoal(NOW);
  const res = await api.post("/api/plans/generate", { goalId: String(goal._id) });
  assert.equal(res.status, 410);
  assert.match(res.body.error, /preview.*confirm/);
  assert.equal(llm.calls.length, 0);
  assert.equal(await StudyPlan.countDocuments(), 0);
});
