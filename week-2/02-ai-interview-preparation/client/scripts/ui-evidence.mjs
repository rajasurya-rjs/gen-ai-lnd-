// Playwright screenshots of the REAL React UI (Vite dev server -> Express -> Gemini + MongoDB).
//   node scripts/ui-evidence.mjs --phase main            (client on 5202 -> server 4202)
//   node scripts/ui-evidence.mjs --phase provider-error  (client on 5212 -> server 4212 with a bad model name)
// Every /api request and response seen by the browser is written to evidence/transcript-ui.json.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
const evidenceDir = path.resolve(here, "../../evidence");
const shots = path.join(evidenceDir, "screenshots");
fs.mkdirSync(shots, { recursive: true });

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};
const phase = arg("phase", "main");
const client = arg("client", phase === "main" ? "http://localhost:5202" : "http://localhost:5212");

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const network = [];
const notes = [];
page.on("response", async (res) => {
  const url = new URL(res.url());
  if (!url.pathname.startsWith("/api/")) return;
  const req = res.request();
  let body;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  network.push({ at: new Date().toISOString(), method: req.method(), path: url.pathname + url.hash, requestBody: req.postData() ? JSON.parse(req.postData()) : undefined, status: res.status(), responseBody: body });
});

const shot = async (name, opts = {}) => {
  await page.screenshot({ path: path.join(shots, name), fullPage: opts.fullPage ?? false });
  console.log(`screenshot ${name}`);
};
const waitForApi = (pathPart, method = "POST") => page.waitForResponse((r) => r.url().includes(pathPart) && r.request().method() === method, { timeout: 120000 });

/**
 * Clicks an AI button and waits for the API response. The Gemini free-tier quota
 * is shared with parallel work, so a 502 can be a real 429 from the provider: the
 * failure state is screenshotted and noted, then the same form is resubmitted
 * after 60 s (at most twice). Nothing is hidden: every attempt is in the transcript.
 */
async function submitWithBusyRetry(kind, buttonName, apiPath, loadingText, loadingShot) {
  for (let attempt = 1; ; attempt++) {
    const response = waitForApi(apiPath);
    await page.getByRole("button", { name: buttonName }).click();
    if (attempt === 1) {
      await page.getByText(loadingText).waitFor({ timeout: 5000 }).then(() => shot(loadingShot)).catch(() => notes.push({ step: `${kind} loading screenshot`, note: "response arrived before the loading state could be captured" }));
    }
    const res = await response;
    if (res.status() !== 502 || attempt > 2) return res;
    await page.locator(".error").waitFor();
    const file = `ui-${kind}-attempt${attempt}-502-provider-busy.png`;
    await shot(file);
    notes.push({ step: `${kind} via UI`, attempt, status: 502, screenshot: file, note: "provider failure (see server log: 429 quota); nothing saved; resubmitting in 60 s" });
    await page.waitForTimeout(60000);
  }
}

const profiles = await (await fetch(`${client}/api/profiles`)).json();
const idOf = (role, level) => profiles.find((p) => p.role === role && p.experienceLevel === level)?._id;
const feInt = idOf("Frontend Developer", "Intermediate");

if (phase === "main") {
  // 1. Profiles page.
  await page.goto(`${client}/#/profiles`);
  await page.locator(".card").first().waitFor();
  await shot("ui-01-profiles-page.png", { fullPage: true });

  // 2. Validation error from the server (blank topics), shown with field details.
  await page.getByLabel("Target role").fill("Frontend Developer");
  await page.getByLabel("Topics (comma separated)").fill(" , ");
  await page.getByRole("button", { name: "Save profile" }).click();
  await page.locator(".error").waitFor();
  await shot("ui-02-profile-validation-400.png");

  // 3. Create a valid profile.
  await page.getByLabel("Target role").fill("Mobile Developer");
  await page.getByLabel("Experience level").selectOption("Beginner");
  await page.getByLabel("Topics (comma separated)").fill("React Native, JavaScript, Offline storage");
  await Promise.all([waitForApi("/api/profiles"), page.getByRole("button", { name: "Save profile" }).click()]);
  await page.locator(".success").waitFor();
  await shot("ui-03-profile-created.png", { fullPage: true });

  // 4-5. Generate 5 questions for the Frontend (Intermediate) profile: loading state, then the saved set.
  await page.goto(`${client}/#/practice?profile=${feInt}`);
  await page.locator(".profile-summary").first().waitFor();
  await page.getByLabel("Number of questions (1-10)").fill("5");
  const genRes = await submitWithBusyRetry("generate", "Generate questions", "/api/practice/generate", "The interviewer model is writing 5 questions", "ui-04-generating-loading.png");
  notes.push({ step: "generate via UI", status: genRes.status() });
  await page.getByRole("button", { name: "Generate questions" }).waitFor();
  await page.locator("[data-testid=practice-set] li").first().waitFor();
  await shot("ui-05-questions-generated.png", { fullPage: true });

  // 6-7. Type a closures question and an answer, then get a review (conceptual rubric).
  await page.getByLabel("Question", { exact: true }).fill("What is a closure in JavaScript, and why can a stale closure cause bugs in a React useEffect callback?");
  await page
    .getByLabel("Your answer")
    .fill(
      "A closure is a function that remembers the variables from the scope where it was created, even after that outer function has returned. In React, an effect or a setInterval callback created during one render closes over that render's state, so if the dependency array is missing the state variable, the callback keeps reading the old value. The fix is to list the dependency or use the functional updater setCount(c => c + 1)."
    );
  const revRes = await submitWithBusyRetry("review", "Get feedback", "/api/practice/review", "The evaluator model is reviewing your answer", "ui-06-review-loading.png");
  const savedReview = await revRes.json();
  notes.push({ step: "review via UI", status: revRes.status(), reviewId: savedReview._id, score: savedReview.score });
  await page.getByRole("heading", { name: "Feedback (saved)" }).waitFor();
  await page.getByRole("heading", { name: "Feedback (saved)" }).scrollIntoViewIfNeeded();
  await shot("ui-07-review-feedback.png", { fullPage: true });

  // 8. Refresh the browser: the feedback is re-read from MongoDB through the API.
  await page.reload();
  await page.getByRole("heading", { name: "Latest saved feedback" }).waitFor();
  const card = page.locator("[data-testid=feedback-card]").first();
  await card.scrollIntoViewIfNeeded();
  const afterReload = await card.innerText();
  notes.push({
    step: "reload practice page",
    feedbackVisibleAfterReload: afterReload.includes(savedReview.question) && afterReload.includes(`${savedReview.score}/10`),
  });
  await shot("ui-08-after-refresh-feedback-still-visible.png");

  // 9-10. Feedback history page, then reload it as well.
  await page.goto(`${client}/#/history?profile=${feInt}`);
  await page.locator("[data-testid=review-list] [data-testid=feedback-card]").first().waitFor();
  await shot("ui-09-feedback-history.png", { fullPage: true });
  await page.reload();
  await page.locator("[data-testid=review-list] [data-testid=feedback-card]").first().waitFor();
  const historyCount = await page.locator("[data-testid=review-list] [data-testid=feedback-card]").count();
  notes.push({ step: "reload history page", reviewCardsAfterReload: historyCount });
  await shot("ui-10-history-after-reload.png");

  // 11. Invalid count through the UI: the server answers 400 before any model call.
  await page.goto(`${client}/#/practice?profile=${feInt}`);
  await page.locator(".profile-summary").first().waitFor();
  await page.getByLabel("Number of questions (1-10)").fill("11");
  await Promise.all([waitForApi("/api/practice/generate"), page.getByRole("button", { name: "Generate questions" }).click()]);
  await page.locator(".error").waitFor();
  await shot("ui-11-invalid-count-400.png");

  // 12-13. Beginner vs Advanced question sets (latest saved sets, loaded from the API).
  for (const [level, file] of [["Beginner", "ui-12-beginner-question-set.png"], ["Advanced", "ui-13-advanced-question-set.png"]]) {
    await page.goto(`${client}/#/practice?profile=${idOf("Frontend Developer", level)}`);
    await page.reload(); // fresh page load: the set shown is read back from MongoDB
    await page.locator("[data-testid=practice-set] li").first().waitFor();
    await page.locator(".panel").first().screenshot({ path: path.join(shots, file) });
    console.log(`screenshot ${file}`);
  }
} else {
  // Provider-error phase: same DB, server started with an invalid GEMINI_MODEL.
  await page.goto(`${client}/#/practice?profile=${feInt}`);
  await page.locator(".profile-summary").first().waitFor();
  await page.getByLabel("Number of questions (1-10)").fill("5");
  await Promise.all([waitForApi("/api/practice/generate"), page.getByRole("button", { name: "Generate questions" }).click()]);
  await page.locator(".error").waitFor();
  await shot("ui-14-provider-error-generate-502.png");
  await page.getByLabel("Question", { exact: true }).fill("Explain closures in JavaScript.");
  await page.getByLabel("Your answer").fill("A closure is a function that keeps access to variables from its outer scope after the outer function returns.");
  await Promise.all([waitForApi("/api/practice/review"), page.getByRole("button", { name: "Get feedback" }).click()]);
  await page.locator(".error").waitFor();
  await page.getByRole("heading", { name: "Latest saved feedback" }).scrollIntoViewIfNeeded();
  await shot("ui-15-provider-error-review-502.png", { fullPage: true });
}

await browser.close();
const file = path.join(evidenceDir, "transcript-ui.json");
const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
all[phase] = { client, capturedAt: new Date().toISOString(), notes, network };
fs.writeFileSync(file, JSON.stringify(all, null, 2) + "\n");
console.log(JSON.stringify(notes, null, 2));
console.log(`wrote ${file} (${network.length} API responses)`);
