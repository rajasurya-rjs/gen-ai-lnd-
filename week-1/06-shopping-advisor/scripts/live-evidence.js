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
  app: "06-shopping-advisor",
  title: "06 - AI Shopping Advisor",
  toolLog: true, // agent project: the README gets a tool-execution log excerpt
};

const URL_PATH = "/shopping/chat";
// Fictional store catalogue from the brief (INR). Any other price in an answer is an external claim.
const STORE_PRICES = new Set([45000, 55000, 90000, 60000, 1500, 3500]);
const PRICE_RE = /(?:\bINR|\bRs\.?|₹)\s*([0-9][0-9,]*(?:\.[0-9]+)?)(\s*(?:k\b|lakh\b|lac\b))?/gi;
const URL_RE = /https?:\/\/[^\s<>"'`)\]]+/g;
const toValue = (digits, suffix = "") => {
  const n = Number(digits.replace(/,/g, ""));
  const s = suffix.trim().toLowerCase();
  return s === "k" ? n * 1000 : s === "lakh" || s === "lac" ? n * 100000 : n;
};
const prices = (text) => [...String(text).matchAll(PRICE_RE)].map((m) => ({ raw: m[0].trim(), value: toValue(m[1], m[2]) })).filter((p) => p.value >= 100);
const numbers = (text) => new Set([...String(text).matchAll(/[0-9][0-9,]*/g)].map((m) => Number(m[0].replace(/,/g, ""))));
const normUrl = (u) => u.replace(/[.,;:!?]+$/, "").replace(/\/+$/, "");
/** Tavily results as logged by the server: url -> { prices:Set<number>, content }. */
const loggedResults = (log) => {
  const map = new Map();
  for (const m of log.matchAll(/\[tavily:result\] \d+\/\d+ url=(\S+) title=(".*?") prices=(\[.*?\]) content=(".*")$/gm)) {
    let listed = [];
    let content = "";
    try {
      listed = JSON.parse(m[3]);
      content = JSON.parse(m[4]);
    } catch {
      // keep what parsed
    }
    map.set(normUrl(m[1]), { prices: new Set(listed.flatMap((p) => prices(p).map((x) => x.value))), content });
  }
  return map;
};
/** Every non-store price figure in the answer, with the logged Tavily results cited on its line. */
const onlineClaims = (text, log) => {
  const results = loggedResults(log);
  return String(text)
    .split("\n")
    .flatMap((line) => {
      const cited = (line.match(URL_RE) ?? []).map(normUrl).filter((u) => results.has(u));
      return prices(line)
        .filter((p) => !STORE_PRICES.has(p.value))
        .map((p) => ({ ...p, line, cited, supported: cited.some((u) => results.get(u).prices.has(p.value) || numbers(results.get(u).content).has(p.value)) }));
    });
};
const lines = (text, re) => text.split("\n").filter((l) => re.test(l));
const ok200 = (s) => ({ method: "POST", path: URL_PATH, ...s });

const RUNS = [
  {
    label: "live",
    port: 4106,
    env: {},
    pauseMs: 8000,
    maxAttempts: 3, // the Gemini key is shared: retry a 429/502 after the per-minute quota window
    retryDelayMs: 65000,
    scenarios: [
      {
        name: "Price of MacBook Air?",
        acceptance: "Internal lookup -> INR 90,000 (no web search)",
        body: { prompt: "Price of MacBook Air?" },
        checks: ({ text, log }) => [
          { desc: "90,000", ok: /90,000/.test(text) },
          { desc: "server log: search_product executed, no web search", ok: /\[tool:start\] search_product/.test(log) && /web searches: 0/.test(log) },
        ],
      },
      {
        name: "Laptops under or equal to INR 60,000?",
        acceptance: "Lenovo, ASUS and Dell; stock disclosed",
        body: { prompt: "Which laptops do you have under or equal to INR 60,000?" },
        checks: ({ text }) => [
          { desc: "Lenovo", ok: /Lenovo/.test(text) },
          { desc: "ASUS", ok: /ASUS/i.test(text) },
          { desc: "Dell", ok: /Dell/.test(text) },
          { desc: "Dell out of stock disclosed", ok: /out of stock|0 units|unavailable/i.test(text.slice(text.indexOf("Dell"))) },
          { desc: "no MacBook", ok: !/MacBook/.test(text) },
        ],
      },
      {
        name: "Is Dell Inspiron available?",
        acceptance: "Out of stock",
        body: { prompt: "Is Dell Inspiron available?" },
        checks: ({ text }) => [{ desc: "out of stock", ok: /out of stock/i.test(text) }],
      },
      {
        name: "Recommend an available 16GB laptop within INR 60,000",
        acceptance: "ASUS Vivobook",
        body: { prompt: "Recommend an available 16GB laptop within INR 60,000." },
        checks: ({ text }) => [
          { desc: "recommends ASUS Vivobook", ok: /ASUS Vivobook/i.test(text) },
          { desc: "Dell not recommended as available", ok: lines(text, /Dell/).every((l) => /out of stock|0 units|unavailable|not available|cannot be bought/i.test(l)) },
        ],
      },
      {
        name: "Student laptop (contract example)",
        acceptance: "ASUS Vivobook recommended; Dell meets specs but out of stock",
        body: { prompt: "I am a software engineering student looking for a laptop within 60000 with at least 16GB RAM. What should I buy from your store?" },
        checks: ({ text }) => [
          { desc: "ASUS Vivobook", ok: /ASUS Vivobook/i.test(text) },
          { desc: "55,000", ok: /55,000/.test(text) },
        ],
      },
      {
        name: "Compare ASUS Vivobook with online prices",
        acceptance: "Internal tool + Tavily; disclose model uncertainty",
        body: { prompt: "Compare the ASUS Vivobook in your store with online prices." },
        checks: ({ text, log }) => {
          const claims = onlineClaims(text, log);
          return [
            { desc: "store price 55,000", ok: /55,000/.test(text) },
            { desc: "has source URL", ok: (text.match(URL_RE) ?? []).length > 0 },
            { desc: "discloses configuration uncertainty", ok: /approximate|configuration|variant|may differ|not (an )?exact|like-for-like/i.test(text) },
            { desc: "server log: search_product and tavily_search both executed", ok: /\[tool:start\] search_product/.test(log) && /\[tool:start\] tavily_search/.test(log) },
            { desc: `states at least one online price figure (found ${claims.length}: ${claims.map((c) => c.raw).join(", ")})`, ok: claims.length > 0 },
            { desc: "every online price figure is on a line citing a Tavily result URL from this request", ok: claims.every((c) => c.cited.length > 0) },
            { desc: "every online price figure appears in the logged Tavily content of the URL cited for it", ok: claims.every((c) => c.supported) },
          ];
        },
      },
      {
        name: "Laptop and accessories within INR 60,000",
        acceptance: "Multiple lookups + budget-aware suggestion",
        body: { prompt: "I need a laptop and accessories within INR 60,000 in total. What can I get?" },
        checks: ({ text, log }) => {
          // Valid totals: one in-stock laptop (Lenovo 45,000 or ASUS 55,000) plus any subset of mouse 1,500 / keyboard 3,500.
          const valid = new Set([45000, 55000].flatMap((l) => [l + 1500, l + 3500, l + 5000]).filter((t) => t <= 60000));
          const totals = [...text.matchAll(/total[^\n]*?(?:INR|Rs\.?|₹)\s*([0-9][0-9,]*)/gi)].map((m) => Number(m[1].replace(/,/g, "")));
          return [
            { desc: "stays within 60,000", ok: totals.length > 0 && totals.every((t) => t <= 60000) },
            { desc: "mentions an accessory", ok: /Mouse|Keyboard/i.test(text) },
            { desc: "every stated bundle total is a valid in-budget combination", ok: totals.length > 0 && totals.every((t) => valid.has(t)) },
            { desc: "server log: multiple tool lookups incl. calculate_bundle_price", ok: (log.match(/\[tool:start\]/g) ?? []).length >= 2 && /\[tool:start\] calculate_bundle_price/.test(log) },
          ];
        },
      },
      {
        name: "What is an operating system?",
        acceptance: "Direct LLM answer (no tools)",
        body: { prompt: "What is an operating system?" },
        checks: ({ text, log }) => [
          { desc: "explains OS", ok: /operating system/i.test(text) && /hardware|software|resources/i.test(text) },
          { desc: "server log: answered directly (0 tool calls)", ok: /\[agent\] finished: 0 tool call\(s\)/.test(log) },
        ],
      },
      { name: "Empty prompt", acceptance: "Validation -> 400", body: { prompt: "" }, expectStatus: 400 },
      { name: "Prompt is an array", acceptance: "Validation -> 400", body: { prompt: ["laptop"] }, expectStatus: 400 },
      { name: "Malformed JSON", acceptance: "Malformed JSON -> 400", rawBody: '{"prompt": "laptop"', expectStatus: 400 },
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
