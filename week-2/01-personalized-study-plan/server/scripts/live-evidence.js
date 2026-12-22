// Drives the REAL running API (real Gemini + local MongoDB) through every acceptance test of the brief
// and writes evidence files. Nothing here is simulated: statuses, bodies and counts are what was observed.
//
// Prerequisites (see README "Live evidence"):
//   1. npm run seed -- --reset
//   2. node src/server.js 2>&1 | tee -a ../evidence/server-log-live.txt     (port 4201)
//   3. npm run evidence
//
// Output: ../evidence/transcript-live.json, ../evidence/db-counts-live.txt, ../evidence/db-saved-plan-live.txt,
//         ../evidence/summary-live.md, ../evidence/server-log-induced-failures.txt
// Step markers are appended to the server log so each request's [llm] / [db] lines can be located.
import "dotenv/config";
import { appendFileSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const EVIDENCE = path.resolve(here, "../../evidence");
const BASE = process.env.EVIDENCE_BASE_URL ?? "http://localhost:4201";
const MONGO_URI = process.env.MONGO_URI ?? "mongodb://127.0.0.1:27017/w2_studypilot";
const SERVER_LOG = path.join(EVIDENCE, "server-log-live.txt");
const INDUCED_LOG = path.join(EVIDENCE, "server-log-induced-failures.txt");

const results = [];
const dbLines = [];
let n = 0;

// ---------- helpers ----------
const truncate = (s, max = 1500) => (typeof s === "string" && s.length > max ? `${s.slice(0, max)}... (${s.length} chars in total)` : s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function mongosh(js) {
  return execFileSync("mongosh", ["--quiet", MONGO_URI, "--eval", js], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}
const planCount = () => Number(mongosh("db.studyplans.countDocuments()"));

function marker(text) {
  if (existsSync(SERVER_LOG)) appendFileSync(SERVER_LOG, `\n===== [evidence] ${text} =====\n`);
}

/** Server-log lines written after the marker for step `n` (until the next marker). */
function logSegment(stepNo) {
  if (!existsSync(SERVER_LOG)) return [];
  const log = readFileSync(SERVER_LOG, "utf8");
  const start = log.lastIndexOf(`===== [evidence] Step ${stepNo}:`);
  if (start < 0) return [];
  const rest = log.slice(start).split("\n").slice(1);
  const end = rest.findIndex((l) => l.startsWith("===== [evidence]"));
  return (end < 0 ? rest : rest.slice(0, end)).filter(Boolean);
}

async function call(method, urlPath, body, { raw, base = BASE } = {}) {
  const init = { method, headers: {} };
  if (raw !== undefined) {
    init.body = raw;
    init.headers["content-type"] = "application/json";
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers["content-type"] = "application/json";
  }
  const started = Date.now();
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(base + urlPath, init);
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    // Back off on a transient upstream failure (shared Gemini quota), at most twice.
    // Only for the main server (the induced-failure servers must show their 502 as is).
    if (res.status === 502 && attempt < 4 && base === BASE && !process.env.EVIDENCE_NO_RETRY) {
      console.log(`     502 from ${urlPath} (attempt ${attempt}); backing off and retrying (shared Gemini quota)`);
      await sleep(8000 * attempt);
      continue;
    }
    return { status: res.status, body: json, headers: res.headers, ms: Date.now() - started, attempts: attempt };
  }
}

/** Runs one scenario: marker, DB count before/after, request, checks. */
async function step(name, acceptance, method, urlPath, body, expectStatus, checksFn = () => [], opts = {}) {
  if (opts.paced) await sleep(4000); // stay under the shared per-minute Gemini quota
  n += 1;
  marker(`Step ${n}: ${name}`);
  const before = planCount();
  const res = await call(method, urlPath, body, opts);
  await sleep(200); // let the server flush its log lines
  const after = planCount();
  const segment = logSegment(n);
  const llmInvocations = segment.filter((l) => l.includes("[llm] invoke")).length;
  const ctx = { res, before, after, llmInvocations, segment };
  const checks = [{ desc: `HTTP ${expectStatus}`, ok: res.status === expectStatus }, ...checksFn(ctx)];
  const entry = {
    n,
    name,
    acceptance,
    method,
    path: urlPath,
    requestBody: truncate(opts.raw ?? (body === undefined ? undefined : JSON.stringify(body))),
    status: res.status,
    expectStatus,
    statusOk: res.status === expectStatus,
    durationMs: res.ms,
    attempts: res.attempts,
    idempotentReplayHeader: res.headers.get("idempotent-replay") ?? undefined,
    response: res.body,
    studyPlanCount: { before, after },
    llmInvocations,
    serverLog: segment,
    checks,
  };
  results.push(entry);
  dbLines.push(`[step ${n}] ${name}: db.studyplans.countDocuments() before=${before} after=${after} (HTTP ${res.status}, llm invocations=${llmInvocations})`);
  const failed = checks.filter((c) => !c.ok);
  console.log(`${failed.length ? "FAIL" : "ok  "} #${n} ${name} -> ${res.status} (${res.ms} ms)${failed.length ? "  failed: " + failed.map((c) => c.desc).join("; ") : ""}`);
  return res;
}

const noWrite = ({ before, after }) => ({ desc: `no StudyPlan written (count ${before} -> ${after})`, ok: before === after });
const noModel = ({ llmInvocations }) => ({ desc: `no model invocation (llm invocations: ${llmInvocations})`, ok: llmInvocations === 0 });
const oneModel = ({ llmInvocations }) => ({ desc: `model invoked (llm invocations: ${llmInvocations})`, ok: llmInvocations >= 1 });

/** Manual-check helper: per-day hours from headings and the minutes of each day's sessions. */
function allocation(text) {
  const days = [];
  for (const line of String(text).split("\n")) {
    const h = line.match(/^\s*Day\s+(\d+)\b.*?(\d+(?:\.\d+)?)\s*h\b/i);
    if (h) {
      days.push({ day: Number(h[1]), headingHours: Number(h[2]), sessionMinutes: 0 });
      continue;
    }
    const m = line.match(/^\s*-\s*(\d+)\s*min\b/i);
    if (m && days.length) days[days.length - 1].sessionMinutes += Number(m[1]);
  }
  const totalHeading = Math.round(days.reduce((s, d) => s + d.headingHours, 0) * 100) / 100;
  const totalSessionHours = Math.round((days.reduce((s, d) => s + d.sessionMinutes, 0) / 60) * 100) / 100;
  return { days, totalHeading, totalSessionHours };
}
function allocationChecks(text, maxPerDay, budget, expectedDays) {
  const a = allocation(text);
  return [
    { desc: `${expectedDays} day heading(s) (found ${a.days.length})`, ok: a.days.length === expectedDays },
    { desc: `every day <= ${maxPerDay} h by heading`, ok: a.days.every((d) => d.headingHours <= maxPerDay + 0.01) },
    { desc: `session minutes per day <= ${maxPerDay * 60} min (${a.days.map((d) => d.sessionMinutes).join("/")})`, ok: a.days.every((d) => d.sessionMinutes <= maxPerDay * 60 + 0.5) },
    { desc: `total ${a.totalSessionHours} h of sessions <= ${budget} h budget`, ok: a.totalSessionHours <= budget + 0.01 },
    { desc: "mentions practice and revision", ok: /practi[cs]e/i.test(text) && /revis/i.test(text) },
  ];
}

function utcDay(offset) {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset)).toISOString().slice(0, 10);
}

// ---------- scenarios ----------
const health = await fetch(`${BASE}/health`).catch(() => null);
if (!health?.ok) {
  console.error(`API not reachable at ${BASE}. Start the server first (see header of this script).`);
  process.exit(1);
}

const goals = await (await fetch(`${BASE}/api/goals`)).json();
const react = goals.find((g) => g.subject === "React");
if (!react) {
  console.error("Seeded React goal not found. Run `npm run seed -- --reset` first.");
  process.exit(1);
}
dbLines.push(`# StudyPlan counts observed with mongosh against ${MONGO_URI} (collection studyplans)`);
dbLines.push(`# run at ${new Date().toISOString()}; seeded React goal ${react._id}, deadline ${react.deadline.slice(0, 10)}, ${react.hoursPerDay} h/day, ${react.proficiency}`);
dbLines.push(`[start] db.studyplans.countDocuments() = ${planCount()}`);

// 1. Preview React goal (deadline today + 4, 1.5 h/day)
const p1 = await step(
  "Preview: React goal (deadline today+4, 1.5 h/day)",
  "Goal four days after today, 1.5 hours/day -> 5 inclusive days; 7.5-hour budget",
  "POST", "/api/plans/preview", { goalId: react._id }, 200,
  (c) => [
    { desc: "days = 5", ok: c.res.body.days === 5 },
    { desc: "availableHours = 7.5", ok: c.res.body.availableHours === 7.5 },
    { desc: "goalVersion = goal.updatedAt", ok: c.res.body.goalVersion === react.updatedAt },
    { desc: "non-empty generatedPlan", ok: typeof c.res.body.generatedPlan === "string" && c.res.body.generatedPlan.length > 0 },
    ...allocationChecks(c.res.body.generatedPlan ?? "", 1.5, 7.5, 5),
    oneModel(c),
    noWrite(c),
  ],
);

// 2. Regenerate
const p2 = await step(
  "Regenerate preview (same goal)",
  "Preview and regenerate -> no new StudyPlan documents",
  "POST", "/api/plans/preview", { goalId: react._id }, 200,
  (c) => [
    { desc: "new previewId", ok: c.res.body.previewId !== p1.body.previewId },
    { desc: "same goalVersion (goal unchanged)", ok: c.res.body.goalVersion === p1.body.goalVersion },
    { desc: "text differs from first preview", ok: c.res.body.generatedPlan !== p1.body.generatedPlan },
    ...allocationChecks(c.res.body.generatedPlan ?? "", 1.5, 7.5, 5),
    oneModel(c),
    noWrite(c),
  ],
  { paced: true },
);

// 3. Confirm the regenerated preview
const confirmBody = { goalId: p2.body.goalId, goalVersion: p2.body.goalVersion, generatedPlan: p2.body.generatedPlan, previewId: p2.body.previewId, days: p2.body.days };
const c1 = await step(
  "Confirm the regenerated preview",
  "Confirm preview -> one saved plan with correct goalId",
  "POST", "/api/plans/confirm", confirmBody, 201,
  (c) => [
    { desc: "count +1", ok: c.after === c.before + 1 },
    { desc: "goalId matches", ok: c.res.body.goalId === react._id },
    { desc: 'source = "ai"', ok: c.res.body.source === "ai" },
    { desc: "generatedPlan = approved preview text", ok: c.res.body.generatedPlan === p2.body.generatedPlan },
    noModel(c),
    { desc: "server log shows [db] StudyPlan.create", ok: c.segment.some((l) => l.includes("[db] StudyPlan.create")) },
  ],
);

// 4. Bonus: duplicate confirmation
await step(
  "Bonus: confirm the same preview again (double click)",
  "Bonus: duplicate confirmation prevented",
  "POST", "/api/plans/confirm", confirmBody, 200,
  (c) => [
    { desc: "same plan _id returned", ok: c.res.body._id === c1.body._id },
    { desc: "Idempotent-Replay: true header", ok: c.res.headers.get("idempotent-replay") === "true" },
    noWrite(c),
    noModel(c),
  ],
);

// 5. Goal edited after preview -> 409
const goalAfter = (await (await fetch(`${BASE}/api/goals`)).json()).find((g) => g._id === react._id);
await step(
  "Edit the React goal (hoursPerDay 1.5 -> 2) after preview #1",
  "(setup for the stale-preview test)",
  "PATCH", `/api/goals/${react._id}`, { hoursPerDay: 2 }, 200,
  (c) => [
    { desc: "updatedAt changed", ok: c.res.body.updatedAt !== goalAfter.updatedAt },
    noModel(c),
  ],
);
await step(
  "Confirm preview #1 after the goal was edited",
  "Goal edited after preview -> HTTP 409; request a new preview",
  "POST", "/api/plans/confirm",
  { goalId: p1.body.goalId, goalVersion: p1.body.goalVersion, generatedPlan: p1.body.generatedPlan, previewId: p1.body.previewId, days: p1.body.days },
  409,
  (c) => [
    { desc: "code STALE_PREVIEW", ok: c.res.body.code === "STALE_PREVIEW" },
    { desc: "message asks for a new preview", ok: /new preview/i.test(c.res.body.error ?? "") },
    noWrite(c),
    noModel(c),
  ],
);
await step(
  "Fresh preview after the edit uses the new DB hours",
  "Fetch goal details from MongoDB (never trust client hours)",
  "POST", "/api/plans/preview", { goalId: react._id }, 200,
  (c) => [
    { desc: "days = 5", ok: c.res.body.days === 5 },
    { desc: "availableHours = 10 (5 x 2 h from the edited goal)", ok: c.res.body.availableHours === 10 },
    { desc: "new goalVersion", ok: c.res.body.goalVersion !== p1.body.goalVersion },
    ...allocationChecks(c.res.body.generatedPlan ?? "", 2, 10, 5),
    oneModel(c),
    noWrite(c),
  ],
  { paced: true },
);
await step("Restore the React goal to 1.5 h/day", "(cleanup)", "PATCH", `/api/goals/${react._id}`, { hoursPerDay: 1.5 }, 200, (c) => [noModel(c)]);

// 6. Deadline today -> one-day plan
marker("Setup: create synthetic goals for the date-window scenarios");
const todayGoal = await call("POST", "/api/goals", { subject: "TypeScript basics", topics: ["Types", "Interfaces", "Generics"], deadline: utcDay(0), hoursPerDay: 2, proficiency: "Beginner" });
await step(
  "Preview: deadline today (2 h/day)",
  "Deadline today -> one-day plan",
  "POST", "/api/plans/preview", { goalId: todayGoal.body._id }, 200,
  (c) => [
    { desc: "days = 1", ok: c.res.body.days === 1 },
    { desc: "availableHours = 2", ok: c.res.body.availableHours === 2 },
    ...allocationChecks(c.res.body.generatedPlan ?? "", 2, 2, 1),
    oneModel(c),
    noWrite(c),
  ],
  { paced: true },
);

// 7. Past deadline / over 30 days -> 400, no model call
const pastGoal = await call("POST", "/api/goals", { subject: "Past deadline goal (synthetic)", topics: ["SQL joins"], deadline: utcDay(-1), hoursPerDay: 1, proficiency: "Intermediate" });
await step("Preview: deadline yesterday", "Past deadline -> HTTP 400; no model invocation", "POST", "/api/plans/preview", { goalId: pastGoal.body._id }, 400,
  (c) => [{ desc: "code DEADLINE_PASSED", ok: c.res.body.code === "DEADLINE_PASSED" }, noModel(c), noWrite(c)]);
const longGoal = await call("POST", "/api/goals", { subject: "31-day goal (synthetic)", topics: ["Algorithms"], deadline: utcDay(30), hoursPerDay: 1, proficiency: "Advanced" });
await step("Preview: deadline today+30 (31 inclusive days)", "Over 30 days -> HTTP 400; no model invocation", "POST", "/api/plans/preview", { goalId: longGoal.body._id }, 400,
  (c) => [{ desc: "code WINDOW_TOO_LONG", ok: c.res.body.code === "WINDOW_TOO_LONG" }, noModel(c), noWrite(c)]);

// 8. Invalid / unknown IDs
await step("Preview: invalid ID 'abc'", "Invalid ID -> HTTP 400", "POST", "/api/plans/preview", { goalId: "abc" }, 400, (c) => [noModel(c), noWrite(c)]);
await step("Preview: unknown (well-formed) ID", "Unknown ID -> HTTP 404", "POST", "/api/plans/preview", { goalId: "64b7f0c2a1b2c3d4e5f60718" }, 404, (c) => [noModel(c), noWrite(c)]);
await step("Confirm: unknown (well-formed) ID", "Unknown ID -> HTTP 404 (confirm)", "POST", "/api/plans/confirm",
  { goalId: "64b7f0c2a1b2c3d4e5f60718", goalVersion: p2.body.goalVersion, generatedPlan: "Day 1 - 1 h" }, 404, (c) => [noModel(c), noWrite(c)]);

// 9. Malformed input
await step("Preview: malformed JSON", "Malformed input -> HTTP 400", "POST", "/api/plans/preview", undefined, 400, (c) => [noModel(c), noWrite(c)], { raw: '{"goalId": ' });
await step("Preview: client tries to send hoursPerDay/deadline", "Never trust client-supplied hours or deadline", "POST", "/api/plans/preview",
  { goalId: react._id, hoursPerDay: 10, deadline: utcDay(20) }, 400, (c) => [noModel(c), noWrite(c)]);
await step("Confirm: blank generatedPlan", "Reject blank text", "POST", "/api/plans/confirm",
  { goalId: react._id, goalVersion: p2.body.goalVersion, generatedPlan: "   " }, 400, (c) => [noModel(c), noWrite(c)]);
await step("Confirm: 50,001-character generatedPlan", "Reject text over 50,000 characters", "POST", "/api/plans/confirm",
  { goalId: react._id, goalVersion: p2.body.goalVersion, generatedPlan: "x".repeat(50001) }, 400, (c) => [noModel(c), noWrite(c)]);
await step("Retired coupled endpoint POST /api/plans/generate", "Old generate-and-save path removed", "POST", "/api/plans/generate", { goalId: react._id }, 410, (c) => [noModel(c), noWrite(c)]);

// 10. Assistant (class-3 stateless chat, same shared model)
await step("Assistant chat (stateless, same LangChain model)", "Existing AI assistant still works", "POST", "/api/ai/chat",
  { prompt: "In two sentences, what is the difference between useEffect and useLayoutEffect?" }, 200,
  (c) => [{ desc: "non-empty response", ok: typeof c.res.body.response === "string" && c.res.body.response.length > 0 }, oneModel(c), noWrite(c)], { paced: true });

// 11. Induced model failures in a SEPARATE server process (same DB, broken model config) -> 502, nothing saved
async function inducedServer(port, env, label) {
  appendFileSync(INDUCED_LOG, `\n===== [evidence] induced failure server: ${label} (port ${port}) =====\n`);
  const child = spawn(process.execPath, ["src/server.js"], {
    cwd: path.resolve(here, ".."),
    env: { ...process.env, PORT: String(port), ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => appendFileSync(INDUCED_LOG, d));
  child.stderr.on("data", (d) => appendFileSync(INDUCED_LOG, d));
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    if ((await fetch(`http://localhost:${port}/health`).catch(() => null))?.ok) return child;
  }
  child.kill();
  throw new Error(`induced server ${label} did not start`);
}
async function inducedStep(name, acceptance, port, env) {
  const child = await inducedServer(port, env, name);
  try {
    n += 1;
    const before = planCount();
    const res = await call("POST", "/api/plans/preview", { goalId: react._id }, { base: `http://localhost:${port}` });
    await sleep(300);
    const after = planCount();
    const checks = [
      { desc: "HTTP 502", ok: res.status === 502 },
      { desc: "message says no plan was saved", ok: /No plan was saved/.test(res.body?.error ?? "") },
      { desc: `no StudyPlan written (count ${before} -> ${after})`, ok: before === after },
    ];
    results.push({ n, name, acceptance, induced: true, env, method: "POST", path: "/api/plans/preview", requestBody: JSON.stringify({ goalId: react._id }),
      status: res.status, expectStatus: 502, statusOk: res.status === 502, durationMs: res.ms, response: res.body, studyPlanCount: { before, after }, checks });
    dbLines.push(`[step ${n}] ${name}: db.studyplans.countDocuments() before=${before} after=${after} (HTTP ${res.status})`);
    console.log(`${checks.every((c) => c.ok) ? "ok  " : "FAIL"} #${n} ${name} -> ${res.status}`);
  } finally {
    child.kill("SIGTERM");
    await sleep(300);
  }
}
writeFileSync(INDUCED_LOG, `# Server output of separately started processes with deliberately broken model settings (${new Date().toISOString()})\n`);
await inducedStep("INDUCED: unknown model name (GEMINI_MODEL=gemini-0-nonexistent)", "Model failure -> HTTP 502; no saved plan", 4291, { GEMINI_MODEL: "gemini-0-nonexistent" });
await inducedStep("INDUCED: LLM_MAX_OUTPUT_TOKENS=64 (answer cut off by the token cap)", "Empty/unusable model answer -> HTTP 502; no saved plan", 4292, { LLM_MAX_OUTPUT_TOKENS: "64" });

// ---------- write evidence ----------
dbLines.push(`[end] db.studyplans.countDocuments() = ${planCount()}`);
writeFileSync(path.join(EVIDENCE, "db-counts-live.txt"), dbLines.join("\n") + "\n");

const savedDump = mongosh(
  `const p = db.studyplans.find({}, { goalId: 1, title: 1, source: 1, previewId: 1, goalVersion: 1, createdAt: 1, generatedPlan: 1 }).toArray();` +
    `const g = db.studygoals.find({}, { subject: 1, topics: 1, deadline: 1, hoursPerDay: 1, proficiency: 1, updatedAt: 1 }).toArray();` +
    `print("db.studygoals.find() ->"); printjson(g); print("\\ndb.studyplans.find() ->"); printjson(p);`,
);
writeFileSync(
  path.join(EVIDENCE, "db-saved-plan-live.txt"),
  `# mongosh ${MONGO_URI} at ${new Date().toISOString()} (synthetic data only)\n${savedDump}\n`,
);

const model = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";
writeFileSync(
  path.join(EVIDENCE, "transcript-live.json"),
  JSON.stringify({ app: "w2-01-personalized-study-plan (StudyPilot)", label: "live", base: BASE, model, generatedAt: new Date().toISOString(), results }, null, 2),
);

const esc = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ");
const summary = [
  "| # | Scenario | Brief expectation | HTTP | StudyPlan count | LLM calls | Checks |",
  "|---|---|---|---|---|---|---|",
  ...results.map((r) => {
    const passed = r.checks.filter((c) => c.ok).length;
    return `| ${r.n} | ${esc(r.name)} | ${esc(r.acceptance)} | ${r.status} | ${r.studyPlanCount.before} -> ${r.studyPlanCount.after} | ${r.induced ? "(separate process)" : r.llmInvocations} | ${passed}/${r.checks.length} pass |`;
  }),
];
const allocs = results
  .filter((r) => r.status === 200 && typeof r.response?.generatedPlan === "string" && r.response.days !== undefined)
  .map((r) => {
    const a = allocation(r.response.generatedPlan);
    return `| ${r.n} | ${esc(r.name)} | ${r.response.days} | ${r.response.availableHours} | ${a.days.map((d) => d.headingHours).join(" / ")} | ${a.days.map((d) => d.sessionMinutes).join(" / ")} | ${a.totalSessionHours} |`;
  });
writeFileSync(
  path.join(EVIDENCE, "summary-live.md"),
  [
    `Live run ${new Date().toISOString()} against ${BASE}, model ${model}.`,
    "",
    ...summary,
    "",
    "Time allocation of each generated preview (parsed from the text):",
    "",
    "| # | Preview | Days | Budget (h) | Hours per day heading | Session minutes per day | Total session hours |",
    "|---|---|---|---|---|---|---|",
    ...allocs,
    "",
  ].join("\n"),
);

const failures = results.filter((r) => r.checks.some((c) => !c.ok));
console.log(`\n${results.length} scenarios, ${failures.length} with failed checks. Evidence written to ${EVIDENCE}`);
process.exitCode = failures.length ? 1 : 0;
