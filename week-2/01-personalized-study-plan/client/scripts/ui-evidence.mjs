// Playwright run of the REAL React UI (vite dev server on 5201 -> API on 4201 -> real Gemini + local MongoDB).
// Saves screenshots of the key states, the /api traffic the UI produced, and mongosh StudyPlan counts.
//
//   cd client && npm run dev          (in another terminal; the API must be running too)
//   npm run evidence:ui
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const EVIDENCE = path.resolve(here, "../../evidence");
const SHOTS = path.join(EVIDENCE, "screenshots");
const BASE = process.env.UI_BASE_URL ?? "http://localhost:5201";
const MONGO_URI = process.env.MONGO_URI ?? "mongodb://127.0.0.1:27017/w2_studypilot";
mkdirSync(SHOTS, { recursive: true });

const planCount = () =>
  Number(execFileSync("mongosh", ["--quiet", MONGO_URI, "--eval", "db.studyplans.countDocuments()"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim());
const dbLines = [`# StudyPlan counts (mongosh, ${MONGO_URI}) during the Playwright UI run ${new Date().toISOString()}`];
const count = (label) => {
  const c = planCount();
  dbLines.push(`[ui] ${label}: db.studyplans.countDocuments() = ${c}`);
  console.log(`count ${label}: ${c}`);
  return c;
};

const network = [];
const cut = (s, max = 600) => (typeof s === "string" && s.length > max ? `${s.slice(0, max)}... (${s.length} chars)` : s);

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
page.on("response", async (res) => {
  const req = res.request();
  if (!req.url().includes("/api/") || req.method() === "GET") return;
  let body;
  try {
    body = await res.text();
  } catch {
    body = undefined;
  }
  const raw = req.postData() ?? undefined;
  network.push({
    at: new Date().toISOString(),
    method: req.method(),
    url: req.url().replace(BASE, ""),
    status: res.status(),
    requestBody: cut(raw),
    requestHasStudentEdit: typeof raw === "string" ? raw.includes("My note: do the Redux practice") : false,
    responseBody: cut(body),
  });
});

const shot = async (name, opts = {}) => {
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), ...opts });
  console.log("screenshot", name);
};
const nav = (label) => page.locator("nav").getByRole("button", { name: label }).click();
const select = page.getByTestId("ai-goal-select");
async function selectGoal(prefix) {
  const value = await select.evaluate((s, p) => [...s.options].find((o) => o.text.startsWith(p))?.value, prefix);
  if (!value) throw new Error(`goal option starting with "${prefix}" not found`);
  await select.selectOption(value);
}
const draftText = page.getByTestId("draft-text");
const panel = page.locator(".ai-panel");

async function editReactHours(hours) {
  await nav("Goals");
  const card = page.locator("article").filter({ has: page.locator("h2", { hasText: /^React$/ }) });
  await card.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Hours per day").fill(String(hours));
  await page.getByRole("button", { name: "Save changes" }).click();
  await card.filter({ hasText: ` ${hours} h/day` }).waitFor();
}

try {
  await page.goto(BASE);
  await page.getByText("Make every study hour count.").waitFor();

  // 1. Goal list (seeded React goal + synthetic goals created by the API evidence run)
  await nav("Goals");
  await page.locator("article h2", { hasText: /^React$/ }).waitFor();
  await shot("ui-01-goal-list", { fullPage: true });

  // 2. Plans page, React goal selected
  await nav("Plans");
  await selectGoal("React -");
  await shot("ui-02-plans-goal-selected");

  // 3. Preview (loading state, then the draft). No StudyPlan may be created.
  const c0 = count("before preview");
  await page.getByTestId("preview-btn").click();
  await page.getByRole("status").filter({ hasText: "nothing is saved during a preview" }).waitFor();
  await shot("ui-03-preview-loading");
  await draftText.waitFor({ timeout: 180000 });
  await panel.scrollIntoViewIfNeeded();
  await shot("ui-04-preview-shown", { fullPage: true });
  const c1 = count("after preview");
  const firstDraft = await draftText.inputValue();

  // 4. Regenerate
  await page.getByTestId("preview-btn").click();
  await page.waitForFunction((prev) => {
    const t = document.querySelector('[data-testid="draft-text"]');
    return t && !t.disabled && t.value !== prev;
  }, firstDraft, { timeout: 180000 });
  await shot("ui-05-regenerated-preview", { fullPage: true });
  const c2 = count("after regenerate");

  // 5. Student edits the draft, then confirms -> exactly one saved plan
  const regenerated = await draftText.inputValue();
  await draftText.fill(`${regenerated}\n\nMy note: do the Redux practice before dinner.`);
  await page.getByTestId("confirm-btn").click();
  await page.getByTestId("saved-plan").waitFor({ timeout: 30000 });
  await shot("ui-06-confirmed-saved-plan", { fullPage: true });
  const c3 = count("after confirm");

  // 6. Stale preview: new preview, edit the goal on the Goals page, come back, confirm -> 409
  await page.getByRole("button", { name: "Start a new preview" }).click();
  await page.getByTestId("preview-btn").click();
  await draftText.waitFor({ timeout: 180000 });
  await page.waitForFunction(() => !document.querySelector('[data-testid="draft-text"]').disabled);
  await editReactHours(2);
  await nav("Plans");
  await page.getByText("Stale: the goal changed after this preview").waitFor();
  const c4 = count("before stale confirm");
  await page.getByTestId("confirm-btn").click();
  await page.getByTestId("ai-error").filter({ hasText: "409" }).waitFor();
  await panel.scrollIntoViewIfNeeded();
  await shot("ui-07-stale-preview-409", { fullPage: true });
  const c5 = count("after stale confirm (409)");

  // 7. Fresh preview after the edit reflects the new DB hours (5 x 2 h = 10 h)
  await page.getByRole("button", { name: "Generate a fresh preview" }).click();
  await page.locator(".chip", { hasText: "10 h budget" }).waitFor({ timeout: 180000 });
  await shot("ui-08-fresh-preview-after-edit", { fullPage: true });
  const c6 = count("after fresh preview");

  // 8. Changing the selected goal resets the preview
  await selectGoal("Past deadline goal");
  await page.getByTestId("draft").waitFor({ state: "detached" });
  await shot("ui-09-preview-reset-on-goal-change");

  // 9. Error state: past deadline -> HTTP 400, no model call
  await page.getByTestId("preview-btn").click();
  await page.getByTestId("ai-error").filter({ hasText: "400" }).waitFor();
  await shot("ui-10-error-past-deadline-400");

  // 10. Deadline today -> one-day plan
  await selectGoal("TypeScript basics");
  await page.getByTestId("preview-btn").click();
  await page.locator(".chip", { hasText: "1 day(s)" }).waitFor({ timeout: 180000 });
  await shot("ui-11-one-day-plan-deadline-today", { fullPage: true });
  const c7 = count("end of UI run");

  // Restore the React goal for later runs.
  await editReactHours(1.5);

  const checks = [
    { desc: "preview created no StudyPlan", ok: c1 === c0 },
    { desc: "regenerate created no StudyPlan", ok: c2 === c1 },
    { desc: "confirm created exactly one StudyPlan", ok: c3 === c2 + 1 },
    { desc: "stale confirm (409) created no StudyPlan", ok: c5 === c4 },
    { desc: "fresh preview / error / one-day previews created no StudyPlan", ok: c7 === c6 && c6 === c5 },
    { desc: "UI saw a 409 from /api/plans/confirm", ok: network.some((r) => r.url.endsWith("/confirm") && r.status === 409) },
    { desc: "UI saw a 201 from /api/plans/confirm", ok: network.some((r) => r.url.endsWith("/confirm") && r.status === 201) },
    { desc: "confirm request carried the edited text", ok: network.some((r) => r.url.endsWith("/confirm") && r.status === 201 && r.requestHasStudentEdit) },
  ];
  for (const c of checks) console.log(c.ok ? "ok  " : "FAIL", c.desc);
  writeFileSync(path.join(EVIDENCE, "ui-network-live.json"), JSON.stringify({ base: BASE, generatedAt: new Date().toISOString(), checks, requests: network }, null, 2));
  writeFileSync(path.join(EVIDENCE, "db-ui-flow-live.txt"), dbLines.join("\n") + "\n");
  process.exitCode = checks.every((c) => c.ok) ? 0 : 1;
} catch (err) {
  await shot("ui-zz-failure", { fullPage: true }).catch(() => {});
  console.error("UI evidence failed:", err);
  writeFileSync(path.join(EVIDENCE, "ui-network-live.json"), JSON.stringify({ base: BASE, error: String(err), requests: network }, null, 2));
  process.exitCode = 1;
} finally {
  await browser.close();
}
