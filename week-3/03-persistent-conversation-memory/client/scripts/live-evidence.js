/**
 * Bonus UI evidence: the React chat reopens MongoDB-stored conversations after a browser refresh.
 *
 * Starts the Assignment 03 server (../server, port 4303, local MongoDB w3_tutor_memory, real Gemini,
 * LOG_MODEL_INPUT_PREVIEW=true for synthetic data) and the Vite dev server (5303), drives Chromium with
 * Playwright, captures every /api request + response, and writes:
 *   evidence/ui-transcript-live.json, evidence/server-log-ui-live.txt, evidence/screenshots/ui-*.png,
 *   and the README block between the UI-EVIDENCE markers.
 * It does NOT reset the database: run server/scripts/live-evidence.js first so conversation A exists.
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const CLIENT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.resolve(CLIENT_DIR, "..");
const SERVER_DIR = path.join(ROOT, "server");
const EVIDENCE = path.join(ROOT, "evidence");
const SHOTS = path.join(EVIDENCE, "screenshots");
const APP_URL = "http://localhost:5303";
const ID_A = "0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01"; // created by server/scripts/live-evidence.js

const serverLog = [];
const backendLines = [];
const network = [];
const steps = [];
const children = [];
let browser; // closed in finally, also when a step fails
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startProcess(label, args, cwd, env, readyPattern, sink) {
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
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

function marker(title) {
  serverLog.push(`\n===== [evidence] ${title} =====`);
  console.log(`== ${title}`);
}

function traceFor(conversationId, from) {
  const line = backendLines
    .slice(from)
    .reverse()
    .find((l) => l.includes(`[llm] input store=mongodb conversation=${conversationId} `));
  const m = line?.match(/messages=(\d+) history=(\d+) roles=(\S+)/);
  return m ? { messages: Number(m[1]), history: Number(m[2]), roles: m[3].split(",") } : null;
}

async function main() {
  await mkdir(SHOTS, { recursive: true });
  marker("START Assignment 03 server (port 4303, MongoDB w3_tutor_memory)");
  await startProcess(
    "server",
    ["src/server.js"],
    SERVER_DIR,
    { PORT: "4303", LOG_MODEL_INPUT_PREVIEW: "true" },
    /listening on http:\/\/localhost:4303/,
    (line) => {
      serverLog.push(line);
      backendLines.push(line);
    }
  );
  await startProcess("vite", ["node_modules/vite/bin/vite.js"], CLIENT_DIR, {}, /Local:.*5303/, () => {});

  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("request", (req) => {
    if (!req.url().includes("/api/")) return;
    network.push({ seq: network.length + 1, method: req.method(), url: req.url().replace(APP_URL, ""), requestBody: req.postDataJSON?.() ?? null, status: null, responseBody: null, _req: req });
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

  const activeId = () => page.getByTestId("active-id").textContent();
  const count = (role) => page.getByTestId(`msg-${role}`).count();
  const shot = async (name) => {
    await page.screenshot({ path: path.join(SHOTS, name), fullPage: true });
    return `evidence/screenshots/${name}`;
  };
  const settle = async () => {
    await page.waitForFunction(
      () =>
        !document.querySelector('[data-testid="list-loading"]') &&
        !document.querySelector('[data-testid="messages-loading"]') &&
        (document.querySelector('[data-testid="msg-user"]') || document.querySelector('[data-testid="empty-transcript"]')),
      null,
      { timeout: 30000 }
    );
    await sleep(300);
  };
  async function send(prompt) {
    const before = network.length;
    await page.getByTestId("prompt").fill(prompt);
    const response = page.waitForResponse((res) => res.url().includes("/api/tutor/chat"), { timeout: 90000 });
    await page.getByTestId("send").click();
    await response;
    await page.waitForFunction(() => !document.querySelector('[data-testid="loading"]'), null, { timeout: 30000 });
    await sleep(250);
    return network.slice(before).find((n) => n.method === "POST");
  }
  async function record(name, acceptance, fn) {
    const n = steps.length + 1;
    marker(`UI step ${n}: ${name}`);
    const from = backendLines.length;
    const netFrom = network.length;
    const result = await fn({ from });
    steps.push({ n, name, acceptance, ...result, requests: network.slice(netFrom).map(({ _req, ...rest }) => rest) });
    console.log(`${result.checks.every((c) => c.pass) ? "PASS" : "FAIL"} #${n} ${name}`);
  }
  const gets = (from, pattern) => network.slice(from).filter((n) => n.method === "GET" && pattern.test(n.url));

  // 1. Page load: saved conversations are listed and the most recent one is reopened.
  await record("Open the page: saved chats load from MongoDB", "Bonus: GET routes feed the chat list", async () => {
    const netFrom = network.length;
    await page.goto(APP_URL);
    await settle();
    return {
      screenshot: await shot("ui-01-saved-chat-reopened-on-load.png"),
      checks: [
        { name: "GET /api/conversations -> 200", pass: gets(netFrom, /^\/api\/conversations$/).some((n) => n.status === 200) },
        { name: "conversation A listed and active", pass: (await activeId()) === ID_A },
        { name: "GET /api/conversations/<A>/messages -> 200", pass: gets(netFrom, new RegExp(`${ID_A}/messages$`)).some((n) => n.status === 200) },
        { name: "A's 8 stored messages are shown", pass: (await count("user")) + (await count("assistant")) === 8 },
      ],
    };
  });

  // 2. New chat, two turns.
  let idP;
  await record("New chat: two turns (Python)", "New chat is saved after its first successful turn", async ({ from }) => {
    await page.getByTestId("new-chat").click();
    idP = await activeId();
    const r1 = await send("My preferred language is Python. Please use it for examples in this chat.");
    const r2 = await send("Which programming language did I say I prefer? Answer in one sentence.");
    const reply = await page.getByTestId("msg-assistant").last().innerText();
    return {
      screenshot: await shot("ui-02-new-python-chat.png"),
      notes: `Reply: ${reply}`,
      checks: [
        { name: "both requests use the new chat's UUID", pass: r1?.requestBody?.conversationId === idP && r2?.requestBody?.conversationId === idP },
        { name: "reply recalls Python", pass: /Python/i.test(reply) },
        { name: "server model input had 4 messages on the second turn", pass: traceFor(idP, from)?.messages === 4 },
        { name: "sidebar marks the chat as saved", pass: (await page.locator(`[data-chat-id="${idP}"]`).getAttribute("data-persisted")) === "true" },
      ],
    };
  });

  // 3. Refresh: both chats reopen from the server.
  await record("Refresh the browser: chats reopen", "Bonus: chats reopen after browser refresh", async () => {
    const netFrom = network.length;
    await page.reload();
    await settle();
    const titles = await page.locator('[data-testid="chat-item"] .chat-title').allInnerTexts();
    return {
      screenshot: await shot("ui-03-after-refresh-chats-reopened.png"),
      checks: [
        // React StrictMode (dev) mounts effects twice, so the list may be requested twice; the first result is ignored.
        { name: "GET /api/conversations after reload -> 200", pass: gets(netFrom, /^\/api\/conversations$/).some((n) => n.status === 200) },
        { name: "2 saved chats listed, most recent (Python) first", pass: titles.length === 2 && /Python/.test(titles[0]) && /JavaScript/.test(titles[1]) },
        { name: "most recent chat reopened with the same UUID", pass: (await activeId()) === idP },
        { name: "its 4 messages restored from GET .../messages", pass: (await count("user")) === 2 && (await count("assistant")) === 2 },
      ],
    };
  });

  // 4. Open A and continue it: the server uses A's stored history.
  await record("Open chat A and continue it", "Reopened chat continues with stored history", async ({ from }) => {
    await page.locator(`[data-chat-id="${ID_A}"]`).click();
    await settle();
    const restored = (await count("user")) + (await count("assistant"));
    const r = await send("Remind me: which language do I prefer? One sentence.");
    const reply = await page.getByTestId("msg-assistant").last().innerText();
    const trace = traceFor(ID_A, from);
    return {
      screenshot: await shot("ui-04-chat-a-continued.png"),
      notes: `Reply: ${reply}`,
      checks: [
        { name: "A's 8 messages restored before sending", pass: restored === 8 },
        { name: "request uses A's ID", pass: r?.requestBody?.conversationId === ID_A },
        { name: "server sent 8 history messages + system + current (10)", pass: trace?.messages === 10 && trace?.history === 8 },
        { name: "reply says JavaScript", pass: /JavaScript/i.test(reply) },
      ],
    };
  });

  // 5. Delete the Python chat from the database, refresh: it is gone.
  await record("Delete the Python chat from the database and refresh", "DELETE route: conversation removed for good", async () => {
    await page.locator(`[data-chat-id="${idP}"]`).click();
    await settle();
    await page.getByTestId("clear-server").click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="msg-user"]').length === 0);
    const del = network.filter((n) => n.method === "DELETE").at(-1);
    await page.reload();
    await settle();
    const ids = await page.getByTestId("chat-item").evaluateAll((els) => els.map((e) => e.dataset.chatId));
    return {
      screenshot: await shot("ui-05-after-delete-and-refresh.png"),
      checks: [
        { name: "DELETE /api/tutor/conversations/<id> -> 204", pass: del?.url === `/api/tutor/conversations/${idP}` && del?.status === 204 },
        { name: "after refresh only conversation A is listed", pass: ids.length === 1 && ids[0] === ID_A },
      ],
    };
  });

  await browser.close();
  const all = network.map(({ _req, ...rest }) => rest);
  const passed = steps.filter((s) => s.checks.every((c) => c.pass)).length;
  await writeFile(
    path.join(EVIDENCE, "ui-transcript-live.json"),
    JSON.stringify({ app: "w3-03 bonus client", generatedAt: new Date().toISOString(), summary: { steps: steps.length, passed, apiRequests: all.length }, steps, network: all }, null, 2) + "\n"
  );
  await writeFile(path.join(EVIDENCE, "server-log-ui-live.txt"), serverLog.join("\n") + "\n");
  await updateReadme(all);
  console.log(`\n${passed}/${steps.length} UI steps passed; ${all.length} API requests captured.`);
}

async function updateReadme(all) {
  const readmePath = path.join(ROOT, "README.md");
  let readme;
  try {
    readme = await readFile(readmePath, "utf8");
  } catch {
    return;
  }
  const esc = (t) => String(t).replace(/\|/g, "\\|").replace(/\s+/g, " ");
  const lines = [
    `UI run: ${new Date().toISOString()}, Chromium via Playwright, real server + MongoDB + Gemini. Generated by \`client/scripts/live-evidence.js\`.`,
    "",
    "| # | Scenario | Checks | Screenshot |",
    "|---|---|---|---|",
    ...steps.map((s) => `| ${s.n} | ${esc(s.name)} | ${s.checks.filter((c) => c.pass).length}/${s.checks.length} pass | [png](${s.screenshot}) |`),
    "",
    "| Seq | Method | URL | conversationId in body | Status |",
    "|---|---|---|---|---|",
    ...all.map((n) => `| ${n.seq} | ${n.method} | ${n.url.replace(/[0-9a-f-]{36}/, (m) => `${m.slice(0, 8)}...`)} | ${n.requestBody?.conversationId ?? "-"} | ${n.status} |`),
    "",
    "<details><summary>UI checks</summary>",
    "",
    ...steps.flatMap((s) => [`##### ${s.n}. ${s.name}`, "", ...(s.notes ? [esc(s.notes), ""] : []), ...s.checks.map((c) => `- ${c.pass ? "PASS" : "FAIL"} ${c.name}`), ""]),
    "</details>",
  ];
  const block = `<!-- UI-EVIDENCE:START -->\n\n${lines.join("\n")}\n\n<!-- UI-EVIDENCE:END -->`;
  await writeFile(readmePath, readme.replace(/<!-- UI-EVIDENCE:START -->[\s\S]*<!-- UI-EVIDENCE:END -->/, block));
}

main()
  .catch((err) => {
    console.error("UI evidence run failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await browser?.close().catch(() => {});
    for (const child of children) child.kill("SIGTERM");
    await Promise.all(children.filter((c) => c.exitCode === null).map((c) => once(c, "exit").catch(() => {})));
    if (process.exitCode) await writeFile(path.join(EVIDENCE, "server-log-ui-live.txt"), serverLog.join("\n") + "\n").catch(() => {});
  });
