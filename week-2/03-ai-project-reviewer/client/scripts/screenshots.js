// Drives the REAL dashboard (Vite dev server -> Express API -> Gemini + MongoDB) with Playwright and saves
// screenshots of the key states to ../evidence/screenshots, plus every /api call to ../evidence/transcript-ui.json.
//
// Prerequisites: seeded DB + `npm run evidence` already run (server), API on 4203, `npm run dev` (5203);
// for the induced-failure shot: bad-model API on 4213 and `API_TARGET=http://localhost:4213 CLIENT_PORT=5213 npx vite`.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const UI = process.env.UI_BASE ?? "http://localhost:5203";
const BAD_UI = process.env.BAD_UI_BASE ?? "http://localhost:5213";
// --only-failure: run just the induced-failure screenshot (12) and write its own transcript file.
const ONLY_FAILURE = process.argv.includes("--only-failure");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SHOTS = path.join(ROOT, "evidence", "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });

const NAMES = {
  complete: "TaskTrack API (synthetic student A)",
  summaryOnly: "Taskly backend (synthetic student B)",
  injection: "QuickTasks (synthetic student C)",
  uiFlow: "NoteKeeper API (synthetic student D)",
};

const network = [];
const checks = [];
const ok = (name, pass) => {
  checks.push({ name, pass: Boolean(pass) });
  console.log(`${pass ? "ok  " : "FAIL"} ${name}`);
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const capture = async (res) => {
  const req = res.request();
  if (!req.url().includes("/api/")) return;
  let body;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  const brief = (b) => (b && typeof b === "object" ? JSON.parse(JSON.stringify(b, (k, v) => (typeof v === "string" && v.length > 300 ? `${v.slice(0, 300)}... (${v.length} chars)` : v))) : b);
  network.push({ at: new Date().toISOString(), method: req.method(), url: req.url(), requestBody: req.postData() ? JSON.parse(req.postData()) : undefined, status: res.status(), responseBody: brief(body) });
};
page.on("response", capture);

const shot = async (name) => {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
  console.log(`saved ${name}.png`);
};
const openSubmission = async (name) => {
  await page.getByRole("button", { name: new RegExp(name.replace(/[()]/g, "\\$&")) }).click();
  await page.getByRole("heading", { level: 2, name }).waitFor();
  await page.waitForLoadState("networkidle");
};
const isApi = (method, re, status) => (r) => r.request().method() === method && re.test(r.url()) && (status === undefined || r.status() === status);

try {
  if (!ONLY_FAILURE) await mainFlow();
  await failureFlow();
} finally {
  const file = ONLY_FAILURE ? "transcript-ui-induced-failure.json" : "transcript-ui.json";
  fs.writeFileSync(path.join(ROOT, "evidence", file), JSON.stringify({ generatedAt: new Date().toISOString(), ui: ONLY_FAILURE ? BAD_UI : UI, checks, network }, null, 2) + "\n");
  await browser.close();
  const failed = checks.filter((c) => !c.pass).length;
  console.log(`${checks.length - failed}/${checks.length} UI checks passed`);
  if (failed) process.exitCode = 1;
}

async function mainFlow() {
  // 01 overview
  await page.goto(UI);
  await page.getByRole("heading", { name: "Submissions" }).waitFor();
  await page.getByRole("button", { name: /NoteKeeper API/ }).waitFor();
  await shot("01-dashboard-overview");

  // 02 rubric form prefilled with the mock rubric
  await page.getByRole("tab", { name: "New rubric" }).click();
  const names = await page.locator(".criterion-row input").evaluateAll((els) => els.map((e) => e.value));
  ok(`rubric form prefilled with mock criteria (${names.join(", ")})`, names.join() === "Functionality,Validation,Error handling,Code organization");
  await shot("02-rubric-form-mock-prefilled");
  await page.getByRole("tab", { name: "New submission" }).click();

  // 03-04 generate a draft in the UI (student D)
  await openSubmission(NAMES.uiFlow);
  const genDone = page.waitForResponse(isApi("POST", /\/api\/submissions\/\w+\/reviews$/), { timeout: 120000 });
  await page.getByRole("button", { name: "Generate AI draft" }).click();
  await page.getByRole("button", { name: "Generating AI draft..." }).waitFor();
  await shot("03-generating-loading-state");
  const gen = await genDone;
  ok(`UI generate -> HTTP ${gen.status()}`, gen.status() === 201);
  await page.locator(".draft-card").first().waitFor();
  await page.waitForLoadState("networkidle");
  ok("draft labelled 'AI draft - not approved'", await page.locator(".draft-card .badge-draft").first().isVisible());
  ok("submission badge still 'Pending review'", (await page.locator(".detail-head .badge").textContent()) === "Pending review");
  await shot("04-ai-draft-not-approved");

  // 05 edit the final feedback
  const textarea = page.locator(".draft-card textarea").first();
  const draftText = await page.locator(".draft-card .draft-text").first().textContent();
  const note = "Instructor note: Solid start. Move the title check into a schema and add the GET /notes handler before resubmitting.";
  await textarea.fill(`${draftText}\n\n${note}`);
  await page.locator(".approve-box").first().scrollIntoViewIfNeeded();
  ok("textarea shows 'edited' marker", await page.locator(".edited").first().isVisible());
  await shot("05-final-feedback-edited");

  // 06 explicit approval
  const approveDone = page.waitForResponse(isApi("PATCH", /\/api\/reviews\/\w+\/approve$/));
  await page.getByRole("button", { name: "Approve and release" }).first().click();
  const appr = await approveDone;
  ok(`UI approve -> HTTP ${appr.status()}`, appr.status() === 200);
  await page.getByRole("heading", { name: "Released feedback (instructor-approved)" }).waitFor();
  await page.waitForLoadState("networkidle");
  ok("released text contains the instructor note", (await page.locator(".released-card > pre.feedback").textContent()).includes(note));
  ok("submission badge now 'Reviewed'", (await page.locator(".detail-head .badge").textContent()) === "Reviewed");
  await shot("06-approved-released");

  // 07 refresh persists
  await page.reload();
  await page.getByRole("heading", { name: "Released feedback (instructor-approved)" }).waitFor();
  await page.waitForLoadState("networkidle");
  ok("after reload: released feedback still shown (from MongoDB)", (await page.locator(".released-card > pre.feedback").textContent()).includes(note));
  await page.locator(".released-card details summary").click();
  ok("after reload: original AI draft kept unchanged", (await page.locator(".released-card details pre").textContent()) === draftText);
  await shot("07-after-refresh-persisted");

  // 08 bonus: second draft side by side (summary-only submission already has one draft from the API run)
  await openSubmission(NAMES.summaryOnly);
  const gen2 = page.waitForResponse(isApi("POST", /\/api\/submissions\/\w+\/reviews$/), { timeout: 120000 });
  await page.getByRole("button", { name: /Generate another AI draft/ }).click();
  const g2 = await gen2;
  ok(`UI comparison draft -> HTTP ${g2.status()}`, g2.status() === 201);
  await page.locator(".draft-grid.two").waitFor();
  await page.waitForLoadState("networkidle");
  ok("two drafts shown side by side", (await page.locator(".draft-card").count()) === 2);
  await shot("08-bonus-two-drafts-side-by-side");

  // 09 injection submission
  await openSubmission(NAMES.injection);
  await shot("09-injection-draft-rubric-authoritative");

  // 10 complete submission: released feedback + comparison draft (cannot replace it)
  await openSubmission(NAMES.complete);
  ok("comparison-only notice shown", await page.getByText("Further drafts are kept for comparison only").isVisible());
  ok("no approve button on the comparison draft", (await page.getByRole("button", { name: "Approve and release" }).count()) === 0);
  await shot("10-released-plus-comparison-draft");

  // 11 validation error surfaced from the API (400)
  await page.getByLabel("Project name").fill("Missing summary example");
  const bad = page.waitForResponse(isApi("POST", /\/api\/submissions$/));
  await page.getByRole("button", { name: "Create submission" }).click();
  const badRes = await bad;
  ok(`empty summary -> HTTP ${badRes.status()}`, badRes.status() === 400);
  await page.locator(".sidebar .error-banner").waitFor();
  await shot("11-validation-error-400");
}

async function failureFlow() {
  // 12 induced provider failure (second Vite -> API started with an invalid model name)
  const badPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  badPage.on("response", capture);
  try {
    await badPage.goto(BAD_UI, { timeout: 5000 });
    await badPage.getByRole("button", { name: /QuickTasks/ }).click();
    await badPage.getByRole("heading", { level: 2, name: NAMES.injection }).waitFor();
    await badPage.waitForLoadState("networkidle");
    const before = await badPage.locator(".draft-card").count();
    const failed = badPage.waitForResponse(isApi("POST", /\/api\/submissions\/\w+\/reviews$/), { timeout: 120000 });
    await badPage.getByRole("button", { name: /Generate/ }).click();
    const f = await failed;
    ok(`induced failure -> HTTP ${f.status()}`, f.status() === 502);
    await badPage.locator(".error-banner").waitFor();
    await badPage.waitForLoadState("networkidle");
    ok(`draft count unchanged on screen (${before} -> ${await badPage.locator(".draft-card").count()})`, before === (await badPage.locator(".draft-card").count()));
    await badPage.screenshot({ path: path.join(SHOTS, "12-induced-provider-failure-502.png"), fullPage: true });
    console.log("saved 12-induced-provider-failure-502.png");
  } catch (err) {
    console.log(`SKIP 12: induced-failure UI not reachable at ${BAD_UI} (${err.message.split("\n")[0]})`);
  }
}
