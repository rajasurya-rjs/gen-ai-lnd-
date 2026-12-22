/**
 * Live browser evidence for the multi-chat UI (real React app + real Assignment 01 backend + real Gemini).
 *
 * Starts:
 *   - the Assignment 01 backend (../../01-memory-enabled-tutor/server) with MEMORY_MODE=map on 4301,
 *     LOG_MODEL_INPUT_PREVIEW=true (synthetic data) and SIMULATE_LLM_FAILURE_MARKER for one labelled 502;
 *   - the Vite dev server on 5302 (proxy /api -> 4301).
 * Drives Chromium with Playwright, records every /api request body + response via page.on('request'/'response'),
 * takes screenshots, and writes evidence/transcript-live.json, evidence/server-log-live.txt and the README table.
 *
 * Requires ../01-memory-enabled-tutor/server/.env (GEMINI_API_KEY) and `npm install` in both folders.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const CLIENT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.resolve(CLIENT_DIR, "..");
const BACKEND_DIR = path.resolve(ROOT, "..", "01-memory-enabled-tutor", "server");
const EVIDENCE = path.join(ROOT, "evidence");
const SHOTS = path.join(EVIDENCE, "screenshots");
const APP_URL = "http://localhost:5302";
const MARKER = "__simulate_provider_failure__";

const serverLog = [];
const backendLines = [];
const network = [];
const steps = [];
const children = [];
let browser; // closed in finally, also when a step fails
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startProcess(label, command, args, cwd, env, readyPattern, sink) {
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  let ready = false;
  const onData = (chunk) => {
    for (const line of chunk.toString().split("\n")) {
      if (!line.trim()) continue;
      sink?.(line);
      if (readyPattern.test(line)) ready = true;
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  return (async () => {
    const deadline = Date.now() + 30000;
    while (!ready) {
      if (child.exitCode !== null) throw new Error(`${label} exited early`);
      if (Date.now() > deadline) throw new Error(`${label} did not start`);
      await sleep(100);
    }
    return child;
  })();
}

function backendSink(line) {
  serverLog.push(line);
  backendLines.push(line);
}

function marker(title) {
  const line = `\n===== [evidence] ${title} =====`;
  serverLog.push(line);
  console.log(line.trim());
}

/** Latest `[llm] input` trace line for a conversation since `from`. */
function traceFor(conversationId, from) {
  const line = backendLines
    .slice(from)
    .reverse()
    .find((l) => l.includes(`[llm] input mode=map conversation=${conversationId} `));
  if (!line) return null;
  const m = line.match(/messages=(\d+) history=(\d+) roles=(\S+)/);
  return m ? { messages: Number(m[1]), history: Number(m[2]), roles: m[3].split(",") } : null;
}

async function main() {
  await mkdir(SHOTS, { recursive: true });

  marker("START Assignment 01 backend (MEMORY_MODE=map, port 4301)");
  await startProcess(
    "backend",
    process.execPath,
    ["src/server.js"],
    BACKEND_DIR,
    { MEMORY_MODE: "map", PORT: "4301", LOG_MODEL_INPUT_PREVIEW: "true", SIMULATE_LLM_FAILURE_MARKER: MARKER },
    /listening on http:\/\/localhost:4301/,
    backendSink
  );
  await startProcess("vite", process.execPath, ["node_modules/vite/bin/vite.js"], CLIENT_DIR, {}, /Local:.*5302/, () => {});

  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

  // ---- network capture: every /api request body and response ----
  page.on("request", (req) => {
    if (!req.url().includes("/api/")) return;
    network.push({
      seq: network.length + 1,
      at: new Date().toISOString(),
      method: req.method(),
      url: req.url().replace(APP_URL, ""),
      requestBody: req.postDataJSON?.() ?? null,
      status: null,
      responseBody: null,
      intercepted: false,
      _req: req,
    });
  });
  page.on("response", async (res) => {
    const entry = network.find((n) => n._req === res.request());
    if (!entry) return;
    entry.status = res.status();
    try {
      entry.responseBody = res.status() === 204 ? null : await res.json();
    } catch {
      entry.responseBody = null;
    }
  });
  page.on("requestfailed", (req) => {
    const entry = network.find((n) => n._req === req);
    if (entry) entry.status = `failed: ${req.failure()?.errorText}`;
  });

  const activeId = () => page.getByTestId("active-id").textContent();
  const count = (role) => page.getByTestId(`msg-${role}`).count();
  const shot = async (name) => {
    await page.screenshot({ path: path.join(SHOTS, name), fullPage: true });
    return `evidence/screenshots/${name}`;
  };

  /** Types a prompt, sends it and waits until the request settles (reply or error). */
  async function send(prompt) {
    const before = network.length;
    await page.getByTestId("prompt").fill(prompt);
    const response = page.waitForResponse((res) => res.url().includes("/api/tutor/chat"), { timeout: 90000 });
    await page.getByTestId("send").click();
    await response;
    await page.waitForFunction(() => !document.querySelector('[data-testid="loading"]'), null, { timeout: 30000 });
    await sleep(250);
    const req = network.slice(before).find((n) => n.method === "POST");
    return { req };
  }

  async function record(name, acceptance, fn) {
    const n = steps.length + 1;
    marker(`UI step ${n}: ${name}`);
    const from = backendLines.length;
    const netFrom = network.length;
    const result = await fn({ from });
    const step = {
      n,
      name,
      acceptance,
      checks: result.checks,
      screenshot: result.screenshot,
      extraScreenshot: result.extraScreenshot ?? null,
      notes: result.notes ?? null,
      modelInput: result.modelInput ?? null,
      requests: network.slice(netFrom).map(({ _req, ...rest }) => rest),
    };
    steps.push(step);
    const ok = step.checks.every((c) => c.pass);
    console.log(`${ok ? "PASS" : "FAIL"} #${n} ${name}`);
    return result;
  }

  await page.goto(APP_URL);
  await page.getByTestId("prompt").waitFor();
  const firstId = await activeId();

  // 1. Chat A, two messages, same UUID
  let idA;
  await record("New chat A: two messages", "New chat A, send two messages: same UUID in both network requests", async () => {
    idA = await activeId();
    const r1 = await send("My preferred language is JavaScript. Please use it for examples in this chat.");
    const r2 = await send("Which programming language did I say I prefer? Answer in one sentence.");
    const reply = await page.getByTestId("msg-assistant").last().innerText();
    return {
      screenshot: await shot("01-chat-a-two-messages-same-uuid.png"),
      modelInput: traceFor(idA, 0),
      notes: `Reply to the follow-up: ${reply.replace(/\s+/g, " ")}`,
      checks: [
        { name: "first chat ID created by the lazy initializer is a UUID", pass: /^[0-9a-f-]{36}$/.test(firstId) && idA === firstId },
        { name: "request 1 conversationId = chat A", pass: r1.req?.requestBody?.conversationId === idA },
        { name: "request 2 conversationId = chat A (same UUID)", pass: r2.req?.requestBody?.conversationId === idA },
        { name: "both requests 200", pass: r1.req?.status === 200 && r2.req?.status === 200 },
        { name: "follow-up reply recalls JavaScript", pass: /JavaScript/i.test(reply) },
        { name: "backend saw A's history on the follow-up (4 messages)", pass: traceFor(idA, 0)?.messages === 4 },
      ],
    };
  });

  // 2. New chat B: new ID, blank transcript
  let idB;
  await record("New chat B", "New chat B: new ID and blank transcript", async () => {
    await page.getByTestId("new-chat").click();
    idB = await activeId();
    return {
      screenshot: await shot("02-new-chat-b-blank.png"),
      checks: [
        { name: "B has a new UUID different from A", pass: /^[0-9a-f-]{36}$/.test(idB) && idB !== idA },
        { name: "B's transcript is blank", pass: (await page.getByTestId("empty-transcript").count()) === 1 && (await count("user")) === 0 },
        { name: "sidebar lists 2 chats", pass: (await page.getByTestId("chat-item").count()) === 2 },
        { name: "creating a chat sent no request", pass: network.filter((n) => n.method === "POST").length === 2 },
      ],
    };
  });

  // 3. Question in B that refers only to A
  await record("Chat B asks about A's information", "Ask a question in B that refers only to A: no A history is supplied", async ({ from }) => {
    const r = await send("Which programming language did I say I prefer? Answer in one sentence.");
    const reply = await page.getByTestId("msg-assistant").last().innerText();
    const trace = traceFor(idB, from);
    return {
      screenshot: await shot("03-chat-b-no-history-from-a.png"),
      modelInput: trace,
      notes: `Reply in B: ${reply.replace(/\s+/g, " ")}`,
      checks: [
        { name: "request conversationId = chat B", pass: r.req?.requestBody?.conversationId === idB },
        { name: "backend model input for B = system,user only (no A history)", pass: trace?.roles.join(",") === "system,user" },
        { name: "reply does not claim JavaScript", pass: !/JavaScript/i.test(reply) },
      ],
    };
  });

  // 4. Switch back to A: restored transcript, follow-up uses A's ID
  await record("Switch back to A and follow up", "Switch back to A: A transcript restored; follow-ups use A ID", async ({ from }) => {
    await page.locator(`[data-chat-id="${idA}"]`).click();
    const restoredUser = await page.getByTestId("msg-user").allInnerTexts();
    const restoredShot = await shot("04-switch-back-a-restored.png");
    const r = await send("Show a one-line hello world in that language.");
    const reply = await page.getByTestId("msg-assistant").last().innerText();
    const trace = traceFor(idA, from);
    return {
      screenshot: restoredShot,
      extraScreenshot: await shot("05-chat-a-follow-up.png"),
      modelInput: trace,
      notes: `Follow-up reply in A: ${reply.replace(/\s+/g, " ")}`,
      checks: [
        { name: "active ID is A again", pass: (await activeId()) === idA },
        { name: "A's two user messages restored", pass: restoredUser.length === 2 && /JavaScript/.test(restoredUser[0]) },
        { name: "follow-up request conversationId = chat A", pass: r.req?.requestBody?.conversationId === idA },
        { name: "backend model input for A has 6 messages (4 history + system + current)", pass: trace?.messages === 6 && trace?.history === 4 },
        { name: "follow-up answer uses JavaScript (console.log)", pass: /console\.log/.test(reply) },
      ],
    };
  });

  // 5. Attempt switch during loading
  await record("Attempt to switch while A is loading", "Attempt switch during loading: blocked; response assigned to originating chat", async () => {
    const assistantInB = 1; // B's single reply from step 3
    await page.getByTestId("prompt").fill("Explain closures in two sentences.");
    await page.getByTestId("send").click();
    await page.getByTestId("loading").waitFor();
    const bButton = page.locator(`[data-chat-id="${idB}"]`);
    const bDisabled = await bButton.isDisabled();
    const newDisabled = await page.getByTestId("new-chat").isDisabled();
    await bButton.click({ force: true }).catch(() => {}); // forced click on a disabled button: must do nothing
    await page.getByTestId("new-chat").click({ force: true }).catch(() => {});
    const stillA = (await activeId()) === idA;
    const loadingShot = await shot("06-switch-blocked-while-loading.png");
    await page.waitForFunction(() => !document.querySelector('[data-testid="loading"]'), null, { timeout: 90000 });
    const lastReply = await page.getByTestId("msg-assistant").last().innerText();
    // Now look at B to confirm the reply did not land there.
    await page.locator(`[data-chat-id="${idB}"]`).click();
    const bAssistant = await count("assistant");
    await page.locator(`[data-chat-id="${idA}"]`).click();
    return {
      screenshot: loadingShot,
      notes: `Reply that arrived in A: ${lastReply.replace(/\s+/g, " ").slice(0, 160)}`,
      checks: [
        { name: "chat B button disabled while pending", pass: bDisabled },
        { name: "New chat disabled while pending", pass: newDisabled },
        { name: "forced clicks did not change the active chat", pass: stillA },
        { name: "still exactly 2 chats (New chat was blocked)", pass: (await page.getByTestId("chat-item").count()) === 2 },
        { name: "reply about closures landed in A", pass: /closure/i.test(lastReply) },
        { name: "B still has only its own 1 assistant message", pass: bAssistant === assistantInB },
      ],
    };
  });

  // 6. Backend 502 (real HTTP 502 from the backend; provider failure simulated inside the backend)
  await record(
    "Backend returns 502 (simulated provider failure inside the real backend)",
    "Backend returns 502: error visible; no fabricated assistant response",
    async ({ from }) => {
      const before = await count("assistant");
      const r = await send(`Explain hoisting. ${MARKER}`);
      const errorText = await page.getByTestId("error").innerText();
      const after = await count("assistant");
      return {
        screenshot: await shot("07-backend-502-error-no-fake-reply.png"),
        notes: "The backend ran with SIMULATE_LLM_FAILURE_MARKER; its tutor service threw before calling Gemini and its error middleware returned a real HTTP 502.",
        checks: [
          { name: "network response status 502", pass: r.req?.status === 502 },
          { name: "error message visible in the chat", pass: /AI service failed.*HTTP 502/.test(errorText) },
          { name: "no assistant message added", pass: after === before },
          { name: "user message marked as not answered", pass: (await page.locator(".bubble.user.failed").count()) === 1 },
          { name: "backend log: turn NOT stored", pass: backendLines.slice(from).some((l) => l.includes(`turn NOT stored (provider failure) conversation=${idA}`)) },
        ],
      };
    }
  );

  // 7. 502 injected by Playwright route interception (never reaches the backend)
  await record("502 injected by Playwright route interception in chat B", "Backend returns 502 (second variant): error visible; no fabricated response", async () => {
    await page.locator(`[data-chat-id="${idB}"]`).click();
    await page.route(
      "**/api/tutor/chat",
      (route) => route.fulfill({ status: 502, json: { error: "AI service failed to produce a response. Please try again later." } }),
      { times: 1 }
    );
    const before = await count("assistant");
    const r = await send("Give me one tip for learning recursion.");
    if (r.req) r.req.intercepted = true;
    const errorText = await page.getByTestId("error").innerText();
    return {
      screenshot: await shot("08-intercepted-502-error.png"),
      notes: "This 502 was produced by page.route() in Playwright; the request never reached the backend.",
      checks: [
        { name: "response status 502", pass: r.req?.status === 502 },
        { name: "error visible", pass: /HTTP 502/.test(errorText) },
        { name: "no assistant message added", pass: (await count("assistant")) === before },
      ],
    };
  });

  // 8. Bonus: clear server memory (DELETE with the selected ID) and local-only delete
  await record("Bonus: clear server memory for B, local delete of a third chat", "Bonus: local delete vs server DELETE", async ({ from }) => {
    const deletes = () => network.filter((n) => n.method === "DELETE").length;
    await page.getByTestId("clear-server").click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="msg-user"]').length === 0);
    const del = network.filter((n) => n.method === "DELETE").at(-1);
    const clearedShot = await shot("09-bonus-clear-server-memory.png");
    await page.getByTestId("new-chat").click();
    const idC = await activeId();
    const deletesBefore = deletes();
    await page.locator(`li:has([data-chat-id="${idC}"]) [data-testid="chat-delete"]`).click();
    await sleep(300);
    return {
      screenshot: clearedShot,
      extraScreenshot: await shot("10-bonus-local-delete.png"),
      checks: [
        { name: "DELETE /api/tutor/conversations/<B id> sent with B's ID", pass: del?.url === `/api/tutor/conversations/${idB}` },
        { name: "DELETE returned 204", pass: del?.status === 204 },
        { name: "backend log: B cleared", pass: backendLines.slice(from).some((l) => l.includes(`cleared mode=map conversation=${idB}`)) },
        { name: "local delete of chat C sent no request", pass: deletes() === deletesBefore },
        { name: "chat C removed from the list", pass: (await page.locator(`[data-chat-id="${idC}"]`).count()) === 0 },
      ],
    };
  });

  // 9. Refresh: everything local disappears
  await record("Refresh the page", "Refresh page: local chat list disappears; no persistence claimed", async () => {
    await page.reload();
    await page.getByTestId("prompt").waitFor();
    const newId = await activeId();
    return {
      screenshot: await shot("11-after-refresh-list-gone.png"),
      notes: "Chat A's history still exists in the backend's RAM Map, but the page no longer knows A's ID, so it cannot reach it (UI state vs server RAM).",
      checks: [
        { name: "exactly one chat in the list", pass: (await page.getByTestId("chat-item").count()) === 1 },
        { name: "it is a new ID (not A or B)", pass: newId !== idA && newId !== idB },
        { name: "transcript is empty", pass: (await count("user")) === 0 && (await count("assistant")) === 0 },
      ],
    };
  });

  await browser.close();

  const all = network.map(({ _req, ...rest }) => rest);
  const passed = steps.filter((s) => s.checks.every((c) => c.pass)).length;
  await writeFile(
    path.join(EVIDENCE, "transcript-live.json"),
    JSON.stringify(
      {
        app: "w3-02-multi-chat-frontend",
        label: "live (Playwright + real backend + real Gemini)",
        generatedAt: new Date().toISOString(),
        ids: { chatA: idA, chatB: idB },
        summary: { steps: steps.length, passed, apiRequests: all.length },
        steps,
        network: all,
      },
      null,
      2
    ) + "\n"
  );
  await writeFile(path.join(EVIDENCE, "server-log-live.txt"), serverLog.join("\n") + "\n");
  await updateReadme(all);
  console.log(`\n${passed}/${steps.length} UI steps passed; ${all.length} API requests captured.`);
}

function short(text, max = 110) {
  const one = String(text ?? "").replace(/\s+/g, " ").trim();
  return (one.length > max ? `${one.slice(0, max)}...` : one).replace(/\|/g, "\\|");
}

async function updateReadme(all) {
  const readmePath = path.join(ROOT, "README.md");
  let readme;
  try {
    readme = await readFile(readmePath, "utf8");
  } catch {
    return;
  }
  const lines = [
    `Live run: ${new Date().toISOString()}, Chromium via Playwright, real Assignment 01 backend (MEMORY_MODE=map) and real Gemini. Generated by \`client/scripts/live-evidence.js\`.`,
    "",
    "| # | Brief scenario | What the UI did | Checks | Screenshot |",
    "|---|---|---|---|---|",
    ...steps.map((s) => {
      const ok = s.checks.filter((c) => c.pass).length;
      return `| ${s.n} | ${short(s.acceptance, 90)} | ${short(s.name, 80)} | ${ok}/${s.checks.length} pass | [png](${s.screenshot}) |`;
    }),
    "",
    "Every `/api` request the page sent (captured with `page.on('request')` / `page.on('response')`):",
    "",
    "| Seq | Method | URL | conversationId in body | Status |",
    "|---|---|---|---|---|",
    ...all.map((n) => `| ${n.seq} | ${n.method} | ${n.url.replace(/[0-9a-f-]{36}/, (m) => `${m.slice(0, 8)}...`)} | ${n.requestBody?.conversationId ?? "-"} | ${n.status}${n.intercepted ? " (Playwright route)" : ""} |`),
    "",
    "<details><summary>Checks and notes per step</summary>",
    "",
  ];
  for (const s of steps) {
    lines.push(`##### ${s.n}. ${s.name}`, "");
    if (s.modelInput) lines.push(`Backend model input: ${s.modelInput.messages} messages (\`${s.modelInput.roles.join(", ")}\`).`, "");
    if (s.notes) lines.push(short(s.notes, 400), "");
    lines.push(...s.checks.map((c) => `- ${c.pass ? "PASS" : "FAIL"} ${c.name}`), "");
  }
  lines.push("</details>");
  const block = `<!-- EVIDENCE:START -->\n\n${lines.join("\n")}\n\n<!-- EVIDENCE:END -->`;
  await writeFile(readmePath, readme.replace(/<!-- EVIDENCE:START -->[\s\S]*<!-- EVIDENCE:END -->/, block));
}

main()
  .catch((err) => {
    console.error("Evidence run failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await browser?.close().catch(() => {});
    for (const child of children) child.kill("SIGTERM");
    await Promise.all(children.filter((c) => c.exitCode === null).map((c) => once(c, "exit").catch(() => {})));
    if (process.exitCode) await writeFile(path.join(EVIDENCE, "server-log-live.txt"), serverLog.join("\n") + "\n").catch(() => {});
  });
