#!/usr/bin/env node
/**
 * Live evidence runner (real Gemini, real server). Reproduces everything under evidence/:
 *   - starts `node src/server.js` with stdout/stderr tee'd to evidence/server-log-<run>.txt
 *   - writes "===== [evidence] Request N: <name> =====" markers into that log, and waits for the
 *     server's own "[http] METHOD /path -> status" line of request N before writing marker N+1
 *     (so a fast 400's log line can never land under the next marker)
 *   - sends every scenario, runs automated fact checks, writes evidence/transcript-<run>.json
 *   - renders evidence/report-<run>.html and screenshots each request card with Playwright
 *     (evidence/screenshots/<run>-NN-<slug>.png)
 *   - regenerates the README block between <!-- EVIDENCE:START --> and <!-- EVIDENCE:END -->
 *
 * Usage (from the project folder, with a real .env):
 *   node scripts/live-evidence.js                 # all runs
 *   node scripts/live-evidence.js --run live      # one run
 *   node scripts/live-evidence.js --render-only   # rebuild report/screenshots/README from saved files
 *   node scripts/live-evidence.js --no-screenshots
 * Playwright is not a project dependency. Install it anywhere (`npm i playwright` in a scratch folder,
 * `npx playwright install chromium`) and point PLAYWRIGHT_DIR at that folder, or install it here with
 * `npm i --no-save playwright`. API keys are read by the server from .env and never printed here.
 */

// ---------------------------------------------------------------------------
// Project configuration
// ---------------------------------------------------------------------------
const PROJECT = {
  app: "03-career-research",
  title: "03 - AI Career Research Assistant",
  toolLog: true, // agent project: the README gets a tool-execution log excerpt
};

const URL_PATH = "/career/analyze";
const SECTION_HEADINGS = [/^\s*1\.\s*Current market requirements/im, /^\s*2\.\s*Existing strengths/im, /^\s*3\.\s*Skill gaps/im, /^\s*4\.\s*\d+-week learning roadmap/im, /^\s*5\.\s*Project recommendations/im, /^\s*6\.\s*Sources/im];
const URLS = /https?:\/\/[^\s<>"'`)\]]+/g;
const hostOf = (u) => {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};
/**
 * Distinct Tavily queries behind the answer that was returned, read from the server's
 * "[search] distinct queries (n): ..." line (searches from a failed follow-up turn are not counted).
 */
const searchQueries = (log) => {
  const m = /\[search\] distinct queries \(\d+\): (.*)$/m.exec(log);
  if (!m) return [];
  try {
    return JSON.parse(`[${m[1].replace(/" , "/g, '","')}]`);
  } catch {
    return [];
  }
};
const distinct = (qs) => new Set(qs.map((q) => q.toLowerCase().replace(/\s+/g, " ").trim()).filter(Boolean));
const retrievedUrls = (log) => [...log.matchAll(/\[search\] retrieved URLs: (.*)$/gm)].flatMap((m) => m[1].split(" , ").map((u) => u.trim()));

const commonChecks = ({ text, log }, location) => {
  const sourcesPart = text.slice(Math.max(text.search(/^\s*6\.\s*Sources/im), 0));
  const sourceHosts = (sourcesPart.match(URLS) ?? []).map(hostOf);
  const citations = [...text.matchAll(/\(((?:[a-z0-9-]+\.)+[a-z]{2,}(?:\s*,\s*(?:[a-z0-9-]+\.)+[a-z]{2,})*)\)\.?\s*$/gim)]
    .flatMap((m) => m[1].split(/\s*,\s*/))
    .map((d) => d.toLowerCase().replace(/^www\./, ""))
    .filter((d) => !/\.(js|ts|net|py)$/.test(d));
  const norm = (u) => u.replace(/[.,;:!?]+$/, "").replace(/\/+$/, "");
  const answerUrls = (text.match(URLS) ?? []).map(norm);
  const logged = retrievedUrls(log);
  const retrieved = new Set(logged.map(norm));
  // Remove verbatim retrieved URLs first (some contain "(" or ","), then every URL left must still be a retrieved one.
  const leftover = (logged.sort((a, b) => b.length - a.length).reduce((t, u) => t.split(u).join(" "), text).match(URLS) ?? []).map(norm);
  const queries = searchQueries(log);
  const locWord = location.split(/[,\s]+/)[0].toLowerCase();
  return [
    { desc: "has all six sections", ok: SECTION_HEADINGS.every((re) => re.test(text)) },
    { desc: "includes at least one source URL", ok: answerUrls.length > 0 },
    { desc: "end-of-bullet domain citations all appear in the Sources list", ok: citations.every((d) => sourceHosts.some((h) => h === d || h.endsWith(`.${d}`) || d.endsWith(`.${h}`))) },
    { desc: "every URL in the answer was returned by Tavily in this request (server log)", ok: leftover.every((u) => retrieved.has(u)) },
    { desc: `server log: answer is based on >= 2 distinct tavily_search queries (${distinct(queries).size})`, ok: distinct(queries).size >= 2 },
    { desc: `server log: a search query names the location ("${locWord}")`, ok: queries.some((q) => q.toLowerCase().includes(locWord)) },
  ];
};
const weeks = (text, n) =>
  Array.from({ length: n }, (_, i) => new RegExp(`Week ${i + 1}\\b`).test(text)).every(Boolean) && !new RegExp(`Week ${n + 1}\\b`).test(text);

const backend = { targetRole: "Backend Developer", currentSkills: ["JavaScript", "Node.js", "Express", "MongoDB"], experienceLevel: "Fresher", location: "India" };
const ok200 = (s) => ({ method: "POST", path: URL_PATH, ...s });

const RUNS = [
  {
    label: "live",
    port: 4103,
    env: {},
    pauseMs: 8000,
    maxAttempts: 3, // the Gemini key is shared: retry a 429/502 after the per-minute quota window
    retryDelayMs: 65000,
    scenarios: [
      {
        name: "Frontend role, React skills (Bengaluru)",
        acceptance: "Frontend role -> frontend-specific roadmap",
        body: { targetRole: "Frontend Developer", currentSkills: ["HTML", "CSS", "JavaScript", "React"], experienceLevel: "Fresher", location: "Bengaluru, India" },
        checks: (r) => [
          ...commonChecks(r, "Bengaluru"),
          { desc: "roadmap has Week 1..Week 4", ok: weeks(r.text, 4) },
          { desc: "frontend-specific (TypeScript/Next/testing)", ok: /TypeScript|Next\.js|testing|Jest/i.test(r.text) },
        ],
      },
      {
        name: "Backend role, Node.js skills (contract example)",
        acceptance: "Backend role -> backend-specific roadmap",
        body: backend,
        checks: (r) => [
          ...commonChecks(r, "India"),
          { desc: "roadmap has Week 1..Week 4", ok: weeks(r.text, 4) },
          { desc: "backend-specific (SQL/Docker/APIs)", ok: /SQL|Docker|REST|API/.test(r.text) },
        ],
      },
      {
        name: "AI Engineer with no AI skills (empty skills array)",
        acceptance: "AI Engineer, no AI skills -> beginner-friendly plan",
        body: { targetRole: "AI Engineer", currentSkills: [], experienceLevel: "Fresher", location: "India" },
        checks: (r) => [...commonChecks(r, "India"), { desc: "starts from fundamentals (Python)", ok: /Python/.test(r.text) }],
      },
      {
        name: "Different location: Backend Developer in Berlin, Germany",
        acceptance: "Different location -> location-relevant research",
        body: { targetRole: "Backend Developer", currentSkills: ["Java", "Spring Boot"], experienceLevel: "Junior (1 year)", location: "Berlin, Germany" },
        checks: (r) => [...commonChecks(r, "Berlin"), { desc: "mentions Berlin/Germany", ok: /Berlin|German/.test(r.text) }],
      },
      {
        name: "Bonus: weeksAvailable = 6 (Data Analyst)",
        acceptance: "Bonus -> roadmap adapts to weeksAvailable",
        body: { targetRole: "Data Analyst", currentSkills: ["Excel"], experienceLevel: "Fresher", location: "Pune, India", weeksAvailable: 6 },
        checks: (r) => [...commonChecks(r, "Pune"), { desc: "roadmap has Week 1..Week 6", ok: weeks(r.text, 6) }],
      },
      { name: "Missing target role", acceptance: "Missing target role -> HTTP 400", body: { currentSkills: ["JavaScript"], experienceLevel: "Fresher", location: "India" }, expectStatus: 400 },
      { name: "currentSkills is a string, not an array", acceptance: "currentSkills must be an array of strings -> 400", body: { ...backend, currentSkills: "JavaScript, Node.js" }, expectStatus: 400 },
      { name: "Invalid weeksAvailable (bonus field)", acceptance: "weeksAvailable validated -> 400", body: { ...backend, currentSkills: [], weeksAvailable: 0 }, expectStatus: 400 },
    ].map(ok200),
  },
  {
    label: "search-failure",
    titleSuffix: "search failure run",
    port: 4113,
    // An invalid (not key-shaped) Tavily key: every search returns 401. dotenv does not override it.
    env: { TAVILY_API_KEY: "invalid-key-for-the-search-failure-run" },
    pauseMs: 8000,
    maxAttempts: 3, // the Gemini key is shared: retry a 429/502 after the per-minute quota window
    retryDelayMs: 65000,
    scenarios: [
      {
        name: "Search failure (server started with an invalid Tavily key)",
        acceptance: "Search failure -> clear disclosure, no invented evidence",
        body: { targetRole: "Backend Developer", currentSkills: ["JavaScript", "Node.js"], experienceLevel: "Fresher", location: "India" },
        checks: ({ text, log }) => [
          { desc: "discloses search failure", ok: /search was unavailable|NOT backed by retrieved sources/.test(text) },
          { desc: "no URLs", ok: !/https?:\/\//.test(text) },
          { desc: "server log: Tavily failure logged as a concise error ([search] failure: Error 401 ...)", ok: /\[search\] failure: Error 401/.test(log) },
          { desc: "server log: no raw fetch Response dump from the Tavily library", ok: !/Response \{|statusText:/.test(log) },
        ],
      },
    ].map(ok200),
  },
];

// ---------------------------------------------------------------------------
// Engine (identical in every week-1 project that has this script)
// ---------------------------------------------------------------------------
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { redact } from "../src/core/logger.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const EVIDENCE = join(ROOT, "evidence");
const SHOTS = join(EVIDENCE, "screenshots");
const args = process.argv.slice(2);
const opt = (name) => args.includes(name);
const onlyRun = args.includes("--run") ? args[args.indexOf("--run") + 1] : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const marker = (n, name) => `===== [evidence] Request ${n}: ${name} =====`;
const MARKER_RE = /^===== \[evidence\] Request (\d+): .* =====$/;
const files = (label) => ({
  log: join(EVIDENCE, `server-log-${label}.txt`),
  transcript: join(EVIDENCE, `transcript-${label}.json`),
  report: join(EVIDENCE, `report-${label}.html`),
});
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50).replace(/-+$/, "");
const shotName = (label, n, name) => `${label}-${String(n).padStart(2, "0")}-${slug(name)}.png`;

/** Server log lines that belong to each request marker (blank lines and health checks dropped). */
function splitLogByRequest(text) {
  const byRequest = new Map();
  let current = null;
  for (const line of text.split("\n")) {
    const m = MARKER_RE.exec(line);
    if (m) {
      current = Number(m[1]);
      byRequest.set(current, []);
    } else if (current !== null && line.trim() && !/\[http\] GET \/health /.test(line)) {
      byRequest.get(current).push(line);
    }
  }
  return byRequest;
}

async function runScenarios(run) {
  const f = files(run.label);
  mkdirSync(EVIDENCE, { recursive: true });
  const out = createWriteStream(f.log);
  let logText = "";
  let partial = "";
  const append = (chunk) => {
    // Belt and braces: the server logger already redacts key-shaped strings; reuse its redact().
    const s = redact(chunk.toString());
    logText += s;
    partial = logText.endsWith("\n") ? "" : logText.slice(logText.lastIndexOf("\n") + 1);
    out.write(s);
    if (opt("--tee")) process.stdout.write(s);
  };

  const server = spawn(process.execPath, ["src/server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(run.port), ...run.env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", append);
  server.stderr.on("data", append);
  const exited = new Promise((r) => server.on("exit", r));

  const base = `http://localhost:${run.port}`;
  const waitFor = async (predicate, timeoutMs, what) => {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (predicate()) return;
      await sleep(50);
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  await waitFor(() => /listening on/.test(logText), 20000, "server start");
  const health = await fetch(`${base}/health`);
  if (!health.ok) throw new Error(`health check failed: ${health.status}`);
  await waitFor(() => /\[http\] GET \/health -> /.test(logText), 5000, "health log line");

  const results = [];
  for (const [i, s] of run.scenarios.entries()) {
    const n = i + 1;
    const expectStatus = s.expectStatus ?? 200;
    await waitFor(() => partial === "", 5000, "a complete log line");
    const markerAt = logText.length;
    append(`\n${marker(n, s.name)}\n`);
    const requestBody = s.rawBody ?? JSON.stringify(s.body);
    const httpLine = new RegExp(`\\[http\\] ${s.method} ${s.path.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")} -> \\d{3}`, "g");

    let attempts = 0;
    let status;
    let response;
    let durationMs;
    for (;;) {
      attempts += 1;
      const started = Date.now();
      const res = await fetch(base + s.path, { method: s.method, headers: { "Content-Type": "application/json" }, body: requestBody });
      const raw = await res.text();
      durationMs = Date.now() - started;
      status = res.status;
      try {
        response = JSON.parse(raw);
      } catch {
        response = raw;
      }
      // Wait for the server's own access-log line for THIS attempt before doing anything else.
      await waitFor(() => (logText.slice(markerAt).match(httpLine) ?? []).length >= attempts, 15000, `[http] line of request ${n}`);
      const transient = (status === 429 || status === 502 || status === 503) && expectStatus === 200;
      if (!transient || attempts >= (run.maxAttempts ?? 2)) break;
      console.log(`  request ${n} returned ${status}; retrying in ${run.retryDelayMs ?? 30000} ms`);
      await sleep(run.retryDelayMs ?? 30000);
    }
    await sleep(150); // let any trailing log line of this request flush
    const log = splitLogByRequest(logText.slice(markerAt)).get(n) ?? [];
    const text = typeof response?.response === "string" ? response.response : "";
    const checks = status === 200 && s.checks ? s.checks({ status, body: response, text, log: log.join("\n") }) : [];
    results.push({
      n,
      name: s.name,
      acceptance: s.acceptance,
      method: s.method,
      path: s.path,
      requestBody,
      status,
      expectStatus,
      statusOk: status === expectStatus,
      durationMs,
      attempts,
      response,
      checks,
    });
    const failed = checks.filter((c) => !c.ok).map((c) => c.desc);
    console.log(`  #${n} ${s.name}: HTTP ${status}${status === expectStatus ? "" : ` (expected ${expectStatus})`}, checks ${checks.length - failed.length}/${checks.length}${failed.length ? ` FAILED: ${failed.join("; ")}` : ""}`);
    if (expectStatus === 200 && n < run.scenarios.length) await sleep(run.pauseMs ?? 5000);
  }

  server.kill("SIGTERM");
  await Promise.race([exited, sleep(5000)]);
  await new Promise((r) => out.end(r));
  const transcript = { app: PROJECT.app, label: run.label, port: run.port, generatedAt: new Date().toISOString(), results };
  writeFileSync(f.transcript, `${JSON.stringify(transcript, null, 2)}\n`);
  return transcript;
}

// ----- report HTML ----------------------------------------------------------
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const STYLE = `<style>
body{font:14px/1.45 -apple-system,Segoe UI,Roboto,sans-serif;background:#f4f5f7;color:#1d2330;margin:0;padding:24px}
h1{font-size:20px;margin:0 0 4px} .meta{color:#5b6475;margin-bottom:18px}
.card{background:#fff;border:1px solid #dde1e8;border-radius:8px;padding:16px 18px;margin:0 0 18px;width:1040px}
header{font-size:15px;display:flex;gap:8px;align-items:center} .num{color:#7a8396}
.badge{margin-left:auto;font:600 12px ui-monospace,monospace;padding:3px 8px;border-radius:4px}
.s2{background:#e3f6e8;color:#13642e}.s4{background:#fdf0dc;color:#8a5300}.s5{background:#fde4e4;color:#9b1c1c}
.acc{color:#5b6475;margin:4px 0 10px;font-size:13px}.label{font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#5b6475;margin:10px 0 4px}
pre{margin:0;padding:10px 12px;border-radius:6px;white-space:pre-wrap;word-break:break-word;font:12.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}
.req{background:#f1f3f7}.resp{background:#0f1720;color:#d7e3f4;border-radius:0}.resp:first-of-type{border-radius:6px 6px 0 0}
pre.resp.text{color:#b8f2c8;padding-left:24px}.log{background:#101418;color:#c9d1d9;font-size:11.5px}
.checks{margin:0;padding-left:18px}.pass{color:#13642e}.fail{color:#9b1c1c}
</style>`;
const pretty = (raw) => {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
};

function renderReport(run, transcript, logText) {
  const logs = splitLogByRequest(logText);
  const cards = transcript.results.map((r) => {
    const resp =
      r.response && typeof r.response.response === "string"
        ? `<pre class="resp">{ "response": </pre><pre class="resp text">${esc(r.response.response)}</pre><pre class="resp">}</pre>`
        : `<pre class="resp">${esc(typeof r.response === "string" ? r.response : JSON.stringify(r.response, null, 2))}</pre>`;
    const checks = r.checks.length
      ? `<div class="label">Fact checks against the brief / starter data</div><ul class="checks">${r.checks
          .map((c) => `<li class="${c.ok ? "pass" : "fail"}">${c.ok ? "PASS" : "FAIL"} - ${esc(c.desc)}</li>`)
          .join("")}</ul>`
      : "";
    const lines = logs.get(r.n) ?? [];
    const log = lines.length ? `<div class="label">Server terminal log for this request</div><pre class="log">${esc(lines.join("\n"))}</pre>` : "";
    return `<section class="card" id="req-${r.n}">
  <header><span class="num">#${r.n}</span> <b>${esc(r.name)}</b><span class="badge s${String(r.status)[0]}">HTTP ${r.status}</span></header>
  <div class="acc">Acceptance: ${esc(r.acceptance)}</div>
  <div class="label">Request</div>
  <pre class="req">${r.method} ${r.path}
Content-Type: application/json

${esc(pretty(r.requestBody))}</pre>
  <div class="label">Response (${r.durationMs} ms)</div>
  ${resp}
  ${checks}
  ${log}
</section>`;
  });
  const title = `${PROJECT.title}${run.titleSuffix ? ` (${run.titleSuffix})` : ""}`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)} - evidence</title>${STYLE}</head><body><h1>${esc(title)}</h1><div class="meta">Live run against ${PROJECT.app} on port ${transcript.port} - ${transcript.generatedAt} - model and search calls are real; API keys are never logged.</div>
${cards.join("\n")}</body></html>`;
}

async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {
    if (!process.env.PLAYWRIGHT_DIR) throw new Error("playwright not found: set PLAYWRIGHT_DIR or `npm i --no-save playwright`");
    return createRequire(join(process.env.PLAYWRIGHT_DIR, "package.json"))("playwright");
  }
}

async function screenshot(run, transcript) {
  const { chromium } = await loadPlaywright();
  mkdirSync(SHOTS, { recursive: true });
  for (const old of readdirSync(SHOTS).filter((name) => name.startsWith(`${run.label}-`))) rmSync(join(SHOTS, old));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(files(run.label).report).href);
    for (const r of transcript.results) {
      await page.locator(`#req-${r.n}`).screenshot({ path: join(SHOTS, shotName(run.label, r.n, r.name)) });
    }
  } finally {
    await browser.close();
  }
}

// ----- README evidence block -------------------------------------------------
const cell = (s) => String(s).replace(/\|/g, "\\|");
const short = (s) => (s.length > 110 ? `${s.slice(0, 110)}...` : s);
const summary = (r) =>
  short((typeof r.response?.response === "string" ? r.response.response : typeof r.response === "string" ? r.response : JSON.stringify(r.response)).replace(/\s+/g, " ").trim());
const shellQuote = (s) => `'${s.replace(/'/g, "'\\''")}'`;
const utc = (iso) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

function toolLogExcerpt(logText) {
  const keep = [];
  for (const line of logText.split("\n")) {
    if (MARKER_RE.test(line)) keep.push(line);
    else if (/^\S+Z (INFO|WARN|ERROR)\s+\[(?!http\])/.test(line)) keep.push(line.length > 330 ? `${line.slice(0, 330)} ...` : line);
  }
  return keep.join("\n");
}

function renderReadmeBlock(loaded) {
  const multi = loaded.length > 1;
  const parts = loaded.map(({ run, transcript, logText }) => {
    let md = multi ? `#### Run: \`${run.label}\` (${utc(transcript.generatedAt)})\n\n` : "";
    md += "| # | Scenario | Expected (brief) | HTTP | Result | Fact checks |\n|---|---|---|---|---|---|\n";
    for (const r of transcript.results) {
      const passed = r.checks.filter((c) => c.ok).length;
      md += `| ${r.n} | ${cell(r.name)} | ${cell(r.acceptance)} | ${r.status} | ${cell(summary(r))} | ${r.checks.length ? `${passed}/${r.checks.length} pass` : "-"} |\n`;
    }
    md += `\n<details><summary>Full requests and responses (${run.label})</summary>\n\n`;
    for (const r of transcript.results) {
      const shot = `evidence/screenshots/${shotName(run.label, r.n, r.name)}`;
      md += `##### ${r.n}. ${r.name} - HTTP ${r.status}\n\n`;
      md += "```bash\n";
      md += `curl -s -X ${r.method} http://localhost:${transcript.port}${r.path} \\\n  -H 'Content-Type: application/json' \\\n  -d ${shellQuote(r.requestBody)}\n`;
      md += "```\n\n```json\n";
      md += `${typeof r.response === "string" ? r.response : JSON.stringify(r.response, null, 2)}\n`;
      md += "```\n\n";
      if (r.checks.length) md += `Fact checks: ${r.checks.map((c) => `${c.ok ? "PASS" : "FAIL"} ${c.desc}`).join("; ")}\n\n`;
      md += `Screenshot: [${shot}](${shot})\n\n`;
    }
    md += "</details>\n\n";
    if (PROJECT.toolLog) {
      md += `<details open><summary>Tool-execution log (${run.label}) - excerpt of evidence/server-log-${run.label}.txt</summary>\n\n`;
      md += "```text\n" + toolLogExcerpt(logText) + "\n```\n\n</details>\n\n";
    }
    return md;
  });
  return `<!-- EVIDENCE:START -->\n\n${parts.join("")}<!-- EVIDENCE:END -->`;
}

function updateReadme(loaded) {
  const path = join(ROOT, "README.md");
  const readme = readFileSync(path, "utf8");
  const start = readme.indexOf("<!-- EVIDENCE:START -->");
  const endTag = "<!-- EVIDENCE:END -->";
  const end = readme.indexOf(endTag);
  if (start < 0 || end < 0) throw new Error("README has no EVIDENCE markers");
  writeFileSync(path, readme.slice(0, start) + renderReadmeBlock(loaded) + readme.slice(end + endTag.length));
}

// ----- main --------------------------------------------------------------------
const runs = RUNS.filter((r) => !onlyRun || r.label === onlyRun);
if (!runs.length) throw new Error(`unknown run "${onlyRun}"`);
for (const run of runs) {
  if (!opt("--render-only")) {
    console.log(`Run "${run.label}" on port ${run.port}`);
    await runScenarios(run);
  }
  const f = files(run.label);
  const transcript = JSON.parse(readFileSync(f.transcript, "utf8"));
  writeFileSync(f.report, renderReport(run, transcript, readFileSync(f.log, "utf8")));
  if (!opt("--no-screenshots")) await screenshot(run, transcript);
}
const loaded = RUNS.filter((run) => existsSync(files(run.label).transcript)).map((run) => ({
  run,
  transcript: JSON.parse(readFileSync(files(run.label).transcript, "utf8")),
  logText: readFileSync(files(run.label).log, "utf8"),
}));
updateReadme(loaded);
console.log("Evidence written to evidence/ and README.md updated.");
