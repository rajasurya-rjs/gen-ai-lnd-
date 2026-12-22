/**
 * Live evidence runner (real Gemini, real processes).
 *
 * Starts `node src/server.js` as child processes with different MEMORY_MODEs,
 * drives every acceptance scenario over HTTP, captures each process's real
 * stdout/stderr, and writes:
 *   evidence/transcript-live.json      every request/response + automated checks + model-input trace
 *   evidence/server-log-live.txt       real server logs (all processes, with section markers)
 *   evidence/model-input-comparison.md stateless vs array vs map model inputs (from the [llm] trace)
 *   README.md                          results table between the EVIDENCE markers
 *
 * Synthetic data only. Needs server/.env with GEMINI_API_KEY. Ports 4301 (main) and 4311 (failure process).
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.resolve(SERVER_DIR, "..");
const EVIDENCE = path.join(ROOT, "evidence");
const MAIN_PORT = 4301;
const FAIL_PORT = 4311;
const MARKER = "__simulate_provider_failure__";
const BAD_MODEL = "gemini-model-that-does-not-exist";

const JS = "My preferred language is JavaScript. Please use it for examples in this chat.";
const PY = "My preferred language is Python. Please use it for examples in this chat.";
const WHICH = "Which programming language did I say I prefer? Answer in one sentence.";

const logText = [];
const logLines = []; // every line from every process, for per-step slicing
const results = [];
const liveChildren = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function section(title) {
  const line = `\n===== [evidence] ${title} =====`;
  logText.push(line);
  logLines.push(line);
  console.log(line);
}

/** Starts a real server process; resolves when it logs "listening". */
async function startServer(label, env) {
  section(`START ${label}`);
  const child = spawn(process.execPath, ["src/server.js"], {
    cwd: SERVER_DIR,
    env: { ...process.env, LOG_MODEL_INPUT_PREVIEW: "true", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const onData = (chunk) => {
    for (const line of chunk.toString().split("\n")) {
      if (!line.trim()) continue;
      logText.push(line);
      logLines.push(line);
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  liveChildren.add(child);
  child.on("exit", (code, signal) => {
    liveChildren.delete(child);
    if (!child.stoppedByRunner) {
      const line = `(evidence runner: ${label} pid ${child.pid} exited UNEXPECTEDLY code=${code} signal=${signal})`;
      logText.push(line);
      console.error(line);
    }
  });
  const deadline = Date.now() + 15000;
  while (!logLines.some((l) => l.includes(`listening on http://localhost:${env.PORT}`) && !l.startsWith("[seen]"))) {
    if (child.exitCode !== null) throw new Error(`${label} exited early (code ${child.exitCode})`);
    if (Date.now() > deadline) throw new Error(`${label} did not start`);
    await sleep(100);
  }
  // Mark the listening line as consumed so a later start of the same port waits for its own line.
  const idx = logLines.findIndex((l) => l.includes(`listening on http://localhost:${env.PORT}`) && !l.startsWith("[seen]"));
  logLines[idx] = `[seen]${logLines[idx]}`;
  logText.push(`(evidence runner: ${label} has OS process id ${child.pid})`);
  return child;
}

async function stopServer(child, label, port = MAIN_PORT) {
  section(`STOP ${label} (SIGTERM to pid ${child.pid})`);
  child.stoppedByRunner = true;
  child.kill("SIGTERM");
  if (child.exitCode === null) await once(child, "exit");
  logText.push(`(evidence runner: pid ${child.pid} exited with code ${child.exitCode})`);
  // Prove the port is really closed (the Map died with the process).
  try {
    await fetch(`http://127.0.0.1:${port}/health`);
    logText.push("(evidence runner: WARNING port still answering)");
  } catch {
    logText.push(`(evidence runner: http://localhost:${port} refuses connections - process is gone)`);
  }
}

function parseTrace(lines) {
  const traces = lines
    .map((l) => l.match(/\[llm\] input mode=(\w+) conversation=(\S+) messages=(\d+) history=(\d+) roles=(\S+)/))
    .filter(Boolean)
    .map(([, mode, conversation, messages, history, roles]) => ({
      mode,
      conversation,
      messages: Number(messages),
      history: Number(history),
      roles: roles.split(","),
    }));
  const previews = lines.filter((l) => /\[llm\]\s+#\d+/.test(l)).map((l) => l.replace(/^.*?\[llm\]\s+/, ""));
  return { trace: traces.at(-1) ?? null, previews };
}

/**
 * Runs one step. `expect` = expected HTTP status. `checks(res, ctx)` returns [{ name, pass }].
 * Expected-200 chat steps are retried (after a pause) if Gemini is rate-limited -> 502.
 */
async function step({ stage, name, acceptance, method = "POST", port = MAIN_PORT, path: urlPath, body, rawBody, expect, checks }) {
  const n = results.length + 1;
  section(`Step ${n} [${stage}] ${name}`);
  const requestBody = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
  let attempts = 0;
  let status;
  let response;
  let lines;
  const started = Date.now();
  while (true) {
    attempts += 1;
    const from = logLines.length;
    const res = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method,
      headers: requestBody === undefined ? {} : { "content-type": "application/json" },
      body: requestBody,
    });
    status = res.status;
    const text = await res.text();
    try {
      response = text ? JSON.parse(text) : null;
    } catch {
      response = text;
    }
    await sleep(150); // let the child flush its log lines
    lines = logLines.slice(from).filter((l) => !l.startsWith("====="));
    const retryable = expect === 200 && status === 502 && attempts < 4;
    if (!retryable) break;
    logText.push(`(evidence runner: got 502 on an expected-200 step, attempt ${attempts}; waiting 20 s before retrying - failure stored nothing)`);
    await sleep(20000);
  }
  const { trace, previews } = parseTrace(lines);
  const ctx = { trace, previews, lines };
  const checkResults = status === expect && checks ? checks(response, ctx) : [];
  const result = {
    n,
    stage,
    name,
    acceptance,
    method,
    path: urlPath,
    port,
    requestBody: requestBody ?? null,
    status,
    expectStatus: expect,
    statusOk: status === expect,
    attempts,
    durationMs: Date.now() - started,
    response,
    modelInput: trace,
    modelInputPreview: previews,
    serverLogLines: lines.map((l) => l.replace(/^\S+ /, "")),
    checks: checkResults,
  };
  results.push(result);
  const passed = result.statusOk && checkResults.every((c) => c.pass);
  console.log(`${passed ? "PASS" : "FAIL"} #${n} ${name}: HTTP ${status}${trace ? ` roles=${trace.roles.join(",")}` : ""}`);
  return result;
}

const chatStep = (stage, name, acceptance, conversationId, prompt, checks, extra = {}) =>
  step({ stage, name, acceptance, path: "/api/tutor/chat", body: { conversationId, prompt }, expect: 200, checks, ...extra });

const rolesAre = (expected) => (ctx) => ({
  name: `model input roles = ${expected}`,
  pass: ctx.trace?.roles.join(",") === expected,
});
const textMatches = (re, label) => (res) => ({ name: label, pass: re.test(res?.response ?? "") });
const textLacks = (re, label) => (res) => ({ name: label, pass: !re.test(res?.response ?? "") });
const logHas = (re, label) => (_res, ctx) => ({ name: label, pass: ctx.lines.some((l) => re.test(l)) });
/** Combines check functions; every check has the signature (response, ctx) -> { name, pass }. */
const all = (...fns) => (res, ctx) => fns.map((f) => f(res, ctx));
const R = (expected) => (_res, ctx) => rolesAre(expected)(ctx);

async function main() {
  await mkdir(EVIDENCE, { recursive: true });
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";

  // ---------------- Stage 1: stateless ----------------
  let server = await startServer("stage 1 MEMORY_MODE=stateless", { MEMORY_MODE: "stateless", PORT: String(MAIN_PORT) });
  await chatStep("stateless", "Stateless: chat A states preference", "Stage 1 - system + current user only", "stage1-chat-a", JS, all(R("system,user")));
  await chatStep(
    "stateless",
    "Stateless: chat A follow-up 'which language?'",
    "Stage 1 - follow-up has no context",
    "stage1-chat-a",
    WHICH,
    all(R("system,user"), textLacks(/JavaScript/i, "answer does not recall JavaScript (no context)"))
  );
  await stopServer(server, "stage 1");

  // ---------------- Stage 2: single shared array ----------------
  server = await startServer("stage 2 MEMORY_MODE=array", { MEMORY_MODE: "array", PORT: String(MAIN_PORT) });
  await chatStep("array", "Array: chat A states JavaScript", "Stage 2 - array stores A's turn", "stage2-chat-a", JS, all(R("system,user")));
  await chatStep(
    "array",
    "Array: chat B states Python (input already contains A's turn)",
    "Stage 2 - shared-history leak",
    "stage2-chat-b",
    PY,
    all(R("system,user,assistant,user"), (_r, ctx) => ({
      name: "chat B's model input contains chat A's JavaScript message",
      pass: ctx.previews.some((p) => /user.*JavaScript/.test(p)),
    }))
  );
  await chatStep(
    "array",
    "Array: chat B asks 'which language?'",
    "Stage 2 - B's answer is built from A+B mixed history",
    "stage2-chat-b",
    WHICH,
    all(R("system,user,assistant,user,assistant,user"))
  );
  await chatStep(
    "array",
    "Array: chat A asks 'which language?' (input now contains B's Python turn)",
    "Stage 2 - A's answer is contaminated by B",
    "stage2-chat-a",
    WHICH,
    all(R("system,user,assistant,user,assistant,user,assistant,user"), (_r, ctx) => ({
      name: "chat A's model input contains chat B's Python message",
      pass: ctx.previews.some((p) => /user.*Python/.test(p)),
    }))
  );
  await step({
    stage: "array",
    name: "Array: DELETE chat A",
    acceptance: "Stage 2 - cannot clear one conversation",
    method: "DELETE",
    path: "/api/tutor/conversations/stage2-chat-a",
    expect: 204,
    checks: all(logHas(/cannot clear only conversation=stage2-chat-a/, "server warns that ALL conversations were cleared")),
  });
  await chatStep("array", "Array: chat B after clearing A has lost its history too", "Stage 2 - clear A wiped B", "stage2-chat-b", WHICH, all(R("system,user")));
  await stopServer(server, "stage 2");

  // ---------------- Stage 3: Map keyed by conversation ID ----------------
  server = await startServer("stage 3 MEMORY_MODE=map (simulated-failure marker enabled)", {
    MEMORY_MODE: "map",
    PORT: String(MAIN_PORT),
    SIMULATE_LLM_FAILURE_MARKER: MARKER,
  });
  await chatStep("map", "Map: chat A states JavaScript", "Chat A: preferred language JavaScript", "chat-a", JS, all(R("system,user")));
  await chatStep(
    "map",
    "Map: chat A asks which language",
    "Chat A: recalls JavaScript",
    "chat-a",
    WHICH,
    all(R("system,user,assistant,user"), textMatches(/JavaScript/i, "answer recalls JavaScript"), textLacks(/Python/i, "answer does not mention Python"))
  );
  await chatStep("map", "Map: chat B states Python", "Chat B: preferred language Python", "chat-b", PY, all(R("system,user")));
  await chatStep(
    "map",
    "Map: chat B asks which language",
    "Chat B: recalls Python, not A's information",
    "chat-b",
    WHICH,
    all(
      R("system,user,assistant,user"),
      textMatches(/Python/i, "answer recalls Python"),
      textLacks(/JavaScript/i, "answer does not mention JavaScript"),
      (_r, ctx) => ({ name: "chat B's model input has no JavaScript message", pass: !ctx.previews.some((p) => /JavaScript/.test(p)) })
    )
  );
  await chatStep(
    "map",
    "Map: chat A asks for a closure example",
    "Simplify previous example (setup)",
    "chat-a",
    "Show me a small closure example (at most 8 lines of code).",
    all(R("system,user,assistant,user,assistant,user"), textMatches(/function|=>/, "answer contains JavaScript code"))
  );
  const exampleTurn = results.at(-1);
  await chatStep(
    "map",
    "Map: chat A asks to simplify the previous example",
    "Uses previous assistant message",
    "chat-a",
    "Simplify the previous example even further.",
    all(R("system,user,assistant,user,assistant,user,assistant,user"), (_r, ctx) => ({
      name: "message #6 sent to the model is the previous assistant example",
      pass:
        ctx.previews.some((p) => p.startsWith("#6 assistant")) &&
        ctx.previews.find((p) => p.startsWith("#6 assistant")).includes(String(exampleTurn.response?.response ?? "").replace(/\s+/g, " ").trim().slice(0, 30)),
    }))
  );
  await step({
    stage: "map",
    name: "Map: chat A model failure (SIMULATED provider error via marker)",
    acceptance: "Model failure: 502, successful-turn history unchanged",
    path: "/api/tutor/chat",
    body: { conversationId: "chat-a", prompt: `Explain hoisting. ${MARKER}` },
    expect: 502,
    checks: all(logHas(/turn NOT stored \(provider failure\) conversation=chat-a history=8 unchanged/, "log: turn NOT stored, history=8 unchanged")),
  });
  await chatStep(
    "map",
    "Map: chat A after the failure - history still the 8 successful messages",
    "Model failure: next turn sees only successful turns",
    "chat-a",
    "What topic did we cover most recently? Answer in one sentence.",
    all(
      (_r, ctx) => ({ name: "model input history = 8 (failed prompt not stored)", pass: ctx.trace?.history === 8 }),
      (_r, ctx) => ({ name: "failed 'hoisting' prompt is not in the model input", pass: !ctx.previews.some((p) => /hoisting/i.test(p)) }),
      textMatches(/closure/i, "answer refers to closures")
    )
  );
  await step({
    stage: "map",
    name: "Map: DELETE chat A",
    acceptance: "Clear chat A: 204",
    method: "DELETE",
    path: "/api/tutor/conversations/chat-a",
    expect: 204,
    checks: all(logHas(/cleared mode=map conversation=chat-a removedMessages=10 \(store: conversations=1 messages=4\)/, "log: A removed (10 msgs), B's 4 remain")),
  });
  await chatStep(
    "map",
    "Map: chat A after clear asks which language",
    "Clear chat A: subsequent A request has empty previous history",
    "chat-a",
    WHICH,
    all(R("system,user"), textLacks(/\bJavaScript\b/i, "answer does not recall JavaScript"))
  );
  await chatStep(
    "map",
    "Map: chat B after clearing A asks which language",
    "Chat B after clearing A: history unaffected",
    "chat-b",
    WHICH,
    all(R("system,user,assistant,user,assistant,user"), textMatches(/Python/i, "answer still recalls Python"))
  );
  await step({ stage: "map", name: "Missing conversationId", acceptance: "Missing ID: 400", path: "/api/tutor/chat", body: { prompt: "Explain closures." }, expect: 400 });
  await step({ stage: "map", name: "Empty prompt", acceptance: "Empty prompt: 400", path: "/api/tutor/chat", body: { conversationId: "chat-b", prompt: "   " }, expect: 400 });
  await step({ stage: "map", name: "Invalid ID characters", acceptance: "ID validation: 400", path: "/api/tutor/chat", body: { conversationId: "chat b/../x", prompt: "Hi" }, expect: 400 });
  await step({ stage: "map", name: "ID longer than 100 characters", acceptance: "ID validation: 400", path: "/api/tutor/chat", body: { conversationId: "x".repeat(101), prompt: "Hi" }, expect: 400 });
  await step({ stage: "map", name: "DELETE with invalid ID", acceptance: "ID validation on clear: 400", method: "DELETE", path: "/api/tutor/conversations/bad%20id", expect: 400 });
  await step({ stage: "map", name: "Malformed JSON", acceptance: "Invalid request: 400", path: "/api/tutor/chat", rawBody: '{"conversationId": "chat-b",', expect: 400 });

  // ---------------- Real restart ----------------
  await stopServer(server, "stage 3 (restart: kill the process)");
  server = await startServer("stage 3 MEMORY_MODE=map after restart (new process)", { MEMORY_MODE: "map", PORT: String(MAIN_PORT) });
  await chatStep(
    "map-restarted",
    "After restart: chat B asks which language",
    "Restart backend: all Map histories disappear",
    "chat-b",
    WHICH,
    all(R("system,user"), textLacks(/\bPython\b/i, "answer does not recall Python"))
  );
  await chatStep("map-restarted", "After restart: chat A asks which language", "Restart backend: all Map histories disappear", "chat-a", WHICH, all(R("system,user")));
  await stopServer(server, "stage 3 after restart");

  // ---------------- Genuine provider failure (separate process, invalid model name) ----------------
  server = await startServer(`failure process GEMINI_MODEL=${BAD_MODEL} on ${FAIL_PORT}`, { MEMORY_MODE: "map", PORT: String(FAIL_PORT), GEMINI_MODEL: BAD_MODEL });
  await step({
    stage: "map-bad-model",
    name: "Real Gemini error (invalid model name) -> 502",
    acceptance: "Model failure: 502 (genuine provider error)",
    port: FAIL_PORT,
    path: "/api/tutor/chat",
    body: { conversationId: "chat-fail", prompt: JS },
    expect: 502,
    checks: all(
      logHas(/\[upstream\].*cause:/, "log: upstream cause recorded"),
      logHas(/turn NOT stored \(provider failure\) conversation=chat-fail history=0 unchanged/, "log: nothing stored")
    ),
  });
  await step({
    stage: "map-bad-model",
    name: "Same ID again: history still empty after the failure",
    acceptance: "Model failure: history unchanged",
    port: FAIL_PORT,
    path: "/api/tutor/chat",
    body: { conversationId: "chat-fail", prompt: WHICH },
    expect: 502,
    checks: all(
      (_r, ctx) => ({ name: "model input = system,user (failed turn was not stored)", pass: ctx.trace?.roles.join(",") === "system,user" }),
      logHas(/history=0 unchanged/, "log: history=0 unchanged")
    ),
  });
  await stopServer(server, "failure process", FAIL_PORT);

  // ---------------- Write evidence ----------------
  const generatedAt = new Date().toISOString();
  const passed = results.filter((r) => r.statusOk && r.checks.every((c) => c.pass)).length;
  await writeFile(
    path.join(EVIDENCE, "transcript-live.json"),
    JSON.stringify({ app: "w3-01-memory-enabled-tutor", label: "live", model, generatedAt, summary: { steps: results.length, passed }, results }, null, 2) + "\n"
  );
  await writeFile(path.join(EVIDENCE, "server-log-live.txt"), logText.join("\n") + "\n");
  await writeFile(path.join(EVIDENCE, "model-input-comparison.md"), comparisonMarkdown(generatedAt, model));
  await updateReadme(generatedAt, model);
  console.log(`\n${passed}/${results.length} steps passed. Evidence written to ${EVIDENCE}`);
}

function comparisonMarkdown(generatedAt, model) {
  const rows = results.filter((r) => r.modelInput);
  const range = (stage) => {
    const ns = results.filter((r) => r.stage === stage).map((r) => r.n);
    return ns.length ? `#${ns[0]}-#${ns.at(-1)}` : "-";
  };
  const out = [
    "# Model input comparison (live run)",
    "",
    `Generated by \`server/scripts/live-evidence.js\` on ${generatedAt} with \`${model}\`. Each row is the message list that the tutor service passed to`,
    "`llm.invoke()` for one request, taken from the server's `[llm] input` trace line (role sequence and count) and the",
    "classroom-only `LOG_MODEL_INPUT_PREVIEW` lines (first 70 characters of each synthetic message; the system prompt text is never logged).",
    "",
    "| # | Stage | Conversation | Request | Messages | History | Roles sent to LangChain |",
    "|---|---|---|---|---|---|---|",
    ...rows.map(
      (r) =>
        `| ${r.n} | ${r.stage} | ${r.modelInput.conversation} | ${r.name.replace(/\|/g, "/")} | ${r.modelInput.messages} | ${r.modelInput.history} | ${r.modelInput.roles.join(", ")} |`
    ),
    "",
    "## What the comparison shows",
    "",
    `- **Stateless** (${range("stateless")}): every input is \`system, user\`. The follow-up cannot be answered from context.`,
    `- **Single array** (${range("array")}): chat B's very first request already carries chat A's turn, and chat A's later request`,
    "  carries chat B's turn, so each model input mixes two students' conversations. Clearing A empties the single array,",
    "  so B loses its history as well (the last array request is back to 2 messages).",
    `- **Map** (${range("map")}; ${range("map-restarted")} after a real restart; ${range("map-bad-model")} invalid-model process): each conversation`,
    "  ID gets only its own history; A and B grow independently, the failed request adds nothing, clearing A leaves B's",
    "  messages, and after the restart every conversation starts again at 2 messages.",
    "",
    "## Per-request message previews",
    "",
  ];
  for (const r of rows) {
    out.push(`### #${r.n} ${r.stage}: ${r.name}`, "", "```text", ...r.modelInputPreview, "```", "");
  }
  return out.join("\n");
}

function short(value, max = 110) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  const one = String(text ?? "").replace(/\s+/g, " ").trim();
  return (one.length > max ? `${one.slice(0, max)}...` : one).replace(/\|/g, "\\|");
}

async function updateReadme(generatedAt, model) {
  const readmePath = path.join(ROOT, "README.md");
  let readme;
  try {
    readme = await readFile(readmePath, "utf8");
  } catch {
    return;
  }
  const lines = [
    `Live run: ${generatedAt}, model \`${model}\`, ${results.length} requests across 5 real server processes. Generated by \`server/scripts/live-evidence.js\`.`,
    "",
    "| # | Stage | Scenario | Brief row / purpose | HTTP | Model input (roles) | Result | Checks |",
    "|---|---|---|---|---|---|---|---|",
    ...results.map((r) => {
      const checks = r.checks.length ? `${r.checks.filter((c) => c.pass).length}/${r.checks.length} pass` : "-";
      const roles = r.modelInput ? `${r.modelInput.messages}: ${r.modelInput.roles.join(",")}` : "(no model call)";
      const shown = r.response && typeof r.response === "object" ? r.response.response ?? r.response.error ?? r.response : r.response ?? "(empty body)";
      return `| ${r.n} | ${r.stage} | ${short(r.name, 70)} | ${short(r.acceptance, 70)} | ${r.status}${r.statusOk ? "" : ` (expected ${r.expectStatus})`} | ${roles} | ${short(shown)} | ${checks} |`;
    }),
    "",
    "<details><summary>Full requests and responses (live)</summary>",
    "",
  ];
  for (const r of results) {
    const port = r.port;
    const curl =
      r.method === "DELETE"
        ? `curl -i -X DELETE http://localhost:${port}${r.path}`
        : `curl -s -X POST http://localhost:${port}${r.path} \\\n  -H 'Content-Type: application/json' \\\n  -d '${r.requestBody}'`;
    lines.push(`##### ${r.n}. [${r.stage}] ${r.name} - HTTP ${r.status}`, "", "```bash", curl, "```", "");
    lines.push("```json", r.response === null ? "(204 No Content)" : JSON.stringify(r.response, null, 2), "```", "");
    if (r.modelInput) lines.push(`Model input: ${r.modelInput.messages} messages (\`${r.modelInput.roles.join(", ")}\`), history before the turn: ${r.modelInput.history}.`, "");
    if (r.checks.length) lines.push(`Checks: ${r.checks.map((c) => `${c.pass ? "PASS" : "FAIL"} ${c.name}`).join("; ")}`, "");
  }
  lines.push("</details>");
  const block = `<!-- EVIDENCE:START -->\n\n${lines.join("\n")}\n\n<!-- EVIDENCE:END -->`;
  readme = readme.replace(/<!-- EVIDENCE:START -->[\s\S]*<!-- EVIDENCE:END -->/, block);
  await writeFile(readmePath, readme);
}

main().catch(async (err) => {
  console.error("Evidence run failed:", err);
  for (const child of liveChildren) child.kill("SIGTERM");
  // Keep the partial server log for diagnosis; it is overwritten by the next successful run.
  await writeFile(path.join(EVIDENCE, "server-log-live.txt"), logText.join("\n") + `\n(evidence runner: run aborted: ${err.message})\n`);
  process.exitCode = 1;
  process.exit(1);
});
