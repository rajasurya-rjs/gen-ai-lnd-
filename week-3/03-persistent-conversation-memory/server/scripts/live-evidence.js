/**
 * Live evidence runner for the MongoDB-backed tutor (real Gemini, real MongoDB, real processes).
 *
 * - Resets the w3_tutor_memory database (synthetic data only), starts `node src/server.js` on 4303.
 * - Drives every acceptance scenario over HTTP, including a REAL restart (SIGTERM + new process),
 *   a genuine provider failure (separate process with an invalid model name, port 4313, same DB) and
 *   a genuine database outage (a PRIVATE throwaway mongod on port 27399 that is killed mid-run; the
 *   shared Homebrew MongoDB on 27017 is never touched).
 * - Captures mongosh snapshots into evidence/db-*.txt, server logs into evidence/server-log-live.txt,
 *   every request/response into evidence/transcript-live.json, and the README results table.
 */
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.resolve(SERVER_DIR, "..");
const EVIDENCE = path.join(ROOT, "evidence");
const MAIN_PORT = 4303;
const FAIL_PORT = 4313;
const OUTAGE_PORT = 4323;
const MONGO_URI = "mongodb://127.0.0.1:27017/w3_tutor_memory";
const OUTAGE_MONGO_PORT = 27399;
const OUTAGE_URI = `mongodb://127.0.0.1:${OUTAGE_MONGO_PORT}/w3_tutor_memory_outage`;
const OUTAGE_DBPATH = path.join(process.env.W3_SCRATCH ?? "/tmp", "w3-03-outage-mongod");
const BAD_MODEL = "gemini-model-that-does-not-exist";

// Synthetic conversation IDs (UUIDs, as the React client creates them).
const ID_A = "0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01";
const ID_B = "7c2e9d4f-1b3a-4c6d-8e7f-9a0b1c2d3e02";
const ID_C = "c3d4e5f6-0718-4a29-8b3c-4d5e6f7a8b03";
const ID_D = "d4e5f6a7-1829-4b3a-9c4d-5e6f7a8b9c04";

const JS = "My preferred language is JavaScript. Please use it for examples in this chat.";
const WHICH = "Which programming language did I say I prefer? Answer in one sentence.";

const logText = [];
const logLines = [];
const results = [];
const dbFiles = [];
const liveChildren = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function section(title) {
  const line = `\n===== [evidence] ${title} =====`;
  logText.push(line);
  logLines.push(line);
  console.log(line.trim());
}

function attach(child, label) {
  liveChildren.add(child);
  const onData = (chunk) => {
    for (const line of chunk.toString().split("\n")) {
      if (!line.trim()) continue;
      logText.push(line);
      logLines.push(line);
    }
  };
  child.stdout?.on("data", onData);
  child.stderr?.on("data", onData);
  child.on("exit", (code, signal) => {
    liveChildren.delete(child);
    if (!child.stoppedByRunner) logText.push(`(evidence runner: ${label} pid ${child.pid} exited code=${code} signal=${signal})`);
  });
}

async function startServer(label, env, { expectExit = false } = {}) {
  section(`START ${label}`);
  const from = logLines.length;
  const child = spawn(process.execPath, ["src/server.js"], {
    cwd: SERVER_DIR,
    env: { ...process.env, LOG_MODEL_INPUT_PREVIEW: "true", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  attach(child, label);
  const deadline = Date.now() + 20000;
  while (true) {
    const fresh = logLines.slice(from);
    if (fresh.some((l) => l.includes(`listening on http://localhost:${env.PORT}`))) break;
    if (child.exitCode !== null) {
      if (expectExit) return { child, exitCode: child.exitCode, lines: logLines.slice(from) };
      throw new Error(`${label} exited early (code ${child.exitCode})`);
    }
    if (Date.now() > deadline) throw new Error(`${label} did not start`);
    await sleep(100);
  }
  logText.push(`(evidence runner: ${label} has OS process id ${child.pid})`);
  return { child };
}

async function stopServer(child, label, port) {
  section(`STOP ${label} (SIGTERM to pid ${child.pid})`);
  child.stoppedByRunner = true;
  child.kill("SIGTERM");
  if (child.exitCode === null) await once(child, "exit");
  logText.push(`(evidence runner: pid ${child.pid} exited with code ${child.exitCode})`);
  try {
    await fetch(`http://127.0.0.1:${port}/health`);
    logText.push("(evidence runner: WARNING port still answering)");
  } catch {
    logText.push(`(evidence runner: http://localhost:${port} refuses connections - process is gone)`);
  }
}

/** mongosh snapshot of the synthetic records; returns the parsed COUNTS line. */
async function dbSnapshot(file, title, focusId, uri = MONGO_URI) {
  const script = `
const total = { conversations: db.conversations.countDocuments(), messages: db.messages.countDocuments() };
print("conversations: " + total.conversations + ", messages: " + total.messages);
db.conversations.find().sort({ updatedAt: -1, _id: 1 }).forEach((c) => {
  print("- Conversation _id=" + c._id + " title=" + JSON.stringify(c.title) + " createdAt=" + c.createdAt.toISOString() + " updatedAt=" + c.updatedAt.toISOString() + " messages=" + db.messages.countDocuments({ conversationId: c._id }));
});
const focus = ${JSON.stringify(focusId ?? null)};
if (focus) {
  print("");
  print("Messages of " + focus + " (sorted createdAt, _id):");
  db.messages.find({ conversationId: focus }).sort({ createdAt: 1, _id: 1 }).forEach((m) => {
    print("  _id=" + m._id + " createdAt=" + m.createdAt.toISOString() + " role=" + m.role.padEnd(9) + " content=" + JSON.stringify(m.content.length > 70 ? m.content.slice(0, 70) + "..." : m.content));
  });
}
print("COUNTS " + JSON.stringify({ ...total, focus: focus ? { conversations: db.conversations.countDocuments({ _id: focus }), messages: db.messages.countDocuments({ conversationId: focus }) } : null }));
`;
  const { stdout } = await run("mongosh", ["--quiet", uri, "--eval", script]);
  const header = [
    `# ${title}`,
    `# captured ${new Date().toISOString()} with: mongosh --quiet ${uri} --eval '<snapshot script in server/scripts/live-evidence.js>'`,
    "# synthetic classroom data only",
    "",
  ].join("\n");
  await writeFile(path.join(EVIDENCE, file), header + stdout);
  dbFiles.push(file);
  const countsLine = stdout.split("\n").find((l) => l.startsWith("COUNTS "));
  return JSON.parse(countsLine.slice(7));
}

function parseTrace(lines) {
  const traces = lines
    .map((l) => l.match(/\[llm\] input store=mongodb conversation=(\S+) messages=(\d+) history=(\d+) roles=(\S+)/))
    .filter(Boolean)
    .map(([, conversation, messages, history, roles]) => ({ conversation, messages: Number(messages), history: Number(history), roles: roles.split(",") }));
  const previews = lines.filter((l) => /\[llm\]\s+#\d+/.test(l)).map((l) => l.replace(/^.*?\[llm\]\s+/, ""));
  return { trace: traces.at(-1) ?? null, previews };
}

async function step({ name, acceptance, method = "POST", port = MAIN_PORT, path: urlPath, body, expect, checks, db }) {
  const n = results.length + 1;
  section(`Step ${n} ${name}`);
  const requestBody = body === undefined ? undefined : JSON.stringify(body);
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
    await sleep(150);
    lines = logLines.slice(from).filter((l) => !l.startsWith("====="));
    if (!(expect === 200 && status === 502 && attempts < 4)) break;
    logText.push(`(evidence runner: got 502 on an expected-200 step, attempt ${attempts}; waiting 20 s before retrying - a failed turn writes nothing)`);
    await sleep(20000);
  }
  const { trace, previews } = parseTrace(lines);
  const dbState = db ? await db() : null;
  const ctx = { trace, previews, lines, db: dbState };
  const checkResults = status === expect && checks ? checks.map((c) => c(response, ctx)) : [];
  const result = {
    n,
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
    dbAfter: dbState,
    serverLogLines: lines.map((l) => l.replace(/^\S+ /, "")),
    checks: checkResults,
  };
  results.push(result);
  const passed = result.statusOk && checkResults.every((c) => c.pass);
  console.log(`${passed ? "PASS" : "FAIL"} #${n} ${name}: HTTP ${status}${trace ? ` roles=${trace.roles.join(",")}` : ""}`);
  return result;
}

const roles = (expected) => (_r, ctx) => ({ name: `model input roles = ${expected}`, pass: ctx.trace?.roles.join(",") === expected });
const text = (re, label) => (r) => ({ name: label, pass: re.test(r?.response ?? "") });
const notText = (re, label) => (r) => ({ name: label, pass: !re.test(r?.response ?? "") });
const logHas = (re, label) => (_r, ctx) => ({ name: label, pass: ctx.lines.some((l) => re.test(l)) });
const dbIs = (expected, label) => (_r, ctx) => ({ name: label, pass: JSON.stringify(ctx.db) === JSON.stringify(expected) });

async function main() {
  await mkdir(EVIDENCE, { recursive: true });
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";

  section("RESET database w3_tutor_memory (synthetic evidence run)");
  await run("mongosh", ["--quiet", MONGO_URI, "--eval", "db.dropDatabase()"]);
  logText.push("(evidence runner: dropped w3_tutor_memory before the run)");

  let { child: server } = await startServer("server (MongoDB w3_tutor_memory)", { PORT: String(MAIN_PORT), MONGO_URI });

  await step({
    name: "Fresh ID A: first turn",
    acceptance: "Fresh ID, successful first turn: one conversation and two message documents",
    path: "/api/tutor/chat",
    body: { conversationId: ID_A, prompt: JS },
    expect: 200,
    db: () => dbSnapshot("db-01-after-first-turn.txt", "After the first successful turn of conversation A", ID_A),
    checks: [
      roles("system,user"),
      dbIs({ conversations: 1, messages: 2, focus: { conversations: 1, messages: 2 } }, "DB: 1 conversation, 2 messages"),
      logHas(/\[db\] upsert conversation=\S+ inserted \(title set\)/, "log: upsert inserted the metadata"),
      logHas(/\[db\] insert messages=2/, "log: 2 messages inserted"),
    ],
  });
  await step({
    name: "Same ID A: second turn",
    acceptance: "Second turn with same ID: same metadata, four message documents",
    path: "/api/tutor/chat",
    body: { conversationId: ID_A, prompt: WHICH },
    expect: 200,
    db: () => dbSnapshot("db-02-after-second-turn.txt", "After the second turn of conversation A (same metadata, 4 messages)", ID_A),
    checks: [
      roles("system,user,assistant,user"),
      text(/JavaScript/i, "answer recalls JavaScript from the stored history"),
      dbIs({ conversations: 1, messages: 4, focus: { conversations: 1, messages: 4 } }, "DB: still 1 conversation, now 4 messages"),
      logHas(/matched \(title kept, updatedAt touched\)/, "log: upsert matched, title kept"),
    ],
  });

  await stopServer(server, "server (real restart: the process is killed)", MAIN_PORT);
  ({ child: server } = await startServer("server again (new process, same database)", { PORT: String(MAIN_PORT), MONGO_URI }));

  await step({
    name: "After restart: reuse ID A",
    acceptance: "Restart backend and reuse ID: previously stored history informs response",
    path: "/api/tutor/chat",
    body: { conversationId: ID_A, prompt: "Show a one-line hello world in the language I prefer." },
    expect: 200,
    db: () => dbSnapshot("db-03-after-restart-turn.txt", "After the first turn on the NEW process (history read back from MongoDB)", ID_A),
    checks: [
      roles("system,user,assistant,user,assistant,user"),
      (_r, ctx) => ({ name: "model input history = 4 messages loaded from MongoDB", pass: ctx.trace?.history === 4 }),
      text(/console\.log/, "answer is JavaScript (console.log), so the stored preference was used"),
      logHas(/\[db\] history conversation=\S+ messages=4/, "log: 4 messages read from MongoDB"),
    ],
  });
  await step({
    name: "Different ID B asks about A's information",
    acceptance: "Send different ID: no messages from first conversation in context",
    path: "/api/tutor/chat",
    body: { conversationId: ID_B, prompt: WHICH },
    expect: 200,
    checks: [
      roles("system,user"),
      notText(/JavaScript/i, "answer does not know JavaScript"),
      (_r, ctx) => ({ name: "no message of A in B's model input", pass: !ctx.previews.some((p) => /JavaScript/.test(p)) }),
    ],
  });
  await step({
    name: "List conversations (B was active last)",
    acceptance: "List conversations: correct titles, latest activity first",
    method: "GET",
    path: "/api/conversations",
    expect: 200,
    checks: [
      (r) => ({ name: "order = [B, A]", pass: Array.isArray(r) && r.map((c) => c.id).join() === [ID_B, ID_A].join() }),
      (r) => ({ name: "titles are the first prompts (A: JavaScript statement, B: the question)", pass: r?.[1]?.title === JS.slice(0, 100) && r?.[0]?.title === WHICH }),
      (r) => ({ name: "items have exactly id, title, updatedAt", pass: r?.every((c) => Object.keys(c).sort().join() === "id,title,updatedAt") }),
      (_r, ctx) => ({ name: "no model call for the list route", pass: !ctx.lines.some((l) => l.includes("[llm]")) }),
    ],
  });
  await step({
    name: "New activity on A",
    acceptance: "List conversations: latest activity first (setup)",
    path: "/api/tutor/chat",
    body: { conversationId: ID_A, prompt: "Thanks! In one sentence, what is a closure?" },
    expect: 200,
    checks: [roles("system,user,assistant,user,assistant,user,assistant,user")],
  });
  await step({
    name: "List conversations again (A now most recent)",
    acceptance: "List conversations: latest activity first",
    method: "GET",
    path: "/api/conversations",
    expect: 200,
    checks: [(r) => ({ name: "order = [A, B]", pass: Array.isArray(r) && r.map((c) => c.id).join() === [ID_A, ID_B].join() })],
  });
  await step({
    name: "Read existing conversation A",
    acceptance: "Read existing conversation: ordered messages",
    method: "GET",
    path: `/api/conversations/${ID_A}/messages`,
    expect: 200,
    checks: [
      (r) => ({ name: "8 messages, roles alternate user/assistant", pass: r?.messages?.length === 8 && r.messages.every((m, i) => m.role === (i % 2 ? "assistant" : "user")) }),
      (r) => ({ name: "first message is the first prompt", pass: r?.messages?.[0]?.content === JS }),
      (r) => ({ name: "only role and content per message", pass: r?.messages?.every((m) => Object.keys(m).sort().join() === "content,role") }),
      (_r, ctx) => ({ name: "no model call for the read route", pass: !ctx.lines.some((l) => l.includes("[llm]")) }),
    ],
  });
  await step({ name: "Read unknown conversation", acceptance: "Read unknown conversation: HTTP 404", method: "GET", path: "/api/conversations/unknown-conversation-id/messages", expect: 404 });
  await step({ name: "Read with invalid ID", acceptance: "ID validation on read: HTTP 400", method: "GET", path: "/api/conversations/bad%20id/messages", expect: 400 });
  await step({
    name: "Missing conversationId",
    acceptance: "Invalid input: HTTP 400",
    path: "/api/tutor/chat",
    body: { prompt: "Explain closures." },
    expect: 400,
  });
  await step({
    name: "Empty prompt",
    acceptance: "Invalid input: HTTP 400 (nothing written)",
    path: "/api/tutor/chat",
    body: { conversationId: ID_C, prompt: "  " },
    expect: 400,
    db: () => dbSnapshot("db-04-after-invalid-requests.txt", "After the 400 requests (no conversation C was created)", ID_C),
    checks: [dbIs({ conversations: 2, messages: 10, focus: { conversations: 0, messages: 0 } }, "DB unchanged: 2 conversations, 10 messages, nothing for C")],
  });

  // ---- genuine provider failure: separate process with an invalid model name, same database ----
  const { child: badModel } = await startServer(`provider-failure process GEMINI_MODEL=${BAD_MODEL} on ${FAIL_PORT} (same database)`, {
    PORT: String(FAIL_PORT),
    MONGO_URI,
    GEMINI_MODEL: BAD_MODEL,
  });
  await step({
    name: "Provider failure on existing conversation A",
    acceptance: "Provider failure: no new successful turn written",
    port: FAIL_PORT,
    path: "/api/tutor/chat",
    body: { conversationId: ID_A, prompt: "Explain hoisting in one sentence." },
    expect: 502,
    checks: [
      logHas(/\[db\] history conversation=\S+ messages=8/, "log: history was read (8 messages)"),
      logHas(/\[upstream\].*404 Not Found/, "log: genuine Gemini 404 for the invalid model"),
      logHas(/turn NOT written \(provider failure\)/, "log: turn NOT written"),
    ],
  });
  await step({
    name: "Provider failure on brand-new conversation C",
    acceptance: "Provider failure: no new successful turn written",
    port: FAIL_PORT,
    path: "/api/tutor/chat",
    body: { conversationId: ID_C, prompt: JS },
    expect: 502,
    db: () => dbSnapshot("db-05-after-provider-failure.txt", "After two provider failures (A unchanged at 8 messages, no conversation C)", ID_A),
    checks: [dbIs({ conversations: 2, messages: 10, focus: { conversations: 1, messages: 8 } }, "DB unchanged: 2 conversations, 10 messages, A still 8")],
  });
  await stopServer(badModel, "provider-failure process", FAIL_PORT);

  // ---- DELETE semantics ----
  await step({
    name: "DELETE conversation B",
    acceptance: "Optional DELETE route: removes metadata + messages (204)",
    method: "DELETE",
    path: `/api/tutor/conversations/${ID_B}`,
    expect: 204,
    db: () => dbSnapshot("db-06-after-delete-b.txt", "After DELETE /api/tutor/conversations/<B>", ID_A),
    checks: [
      logHas(/\[db\] delete conversation=\S+ conversations=1 messages=2/, "log: 1 conversation + 2 messages deleted"),
      dbIs({ conversations: 1, messages: 8, focus: { conversations: 1, messages: 8 } }, "DB: only A remains with 8 messages"),
    ],
  });
  await step({ name: "Read deleted conversation B", acceptance: "After DELETE: HTTP 404", method: "GET", path: `/api/conversations/${ID_B}/messages`, expect: 404 });
  await stopServer(server, "main server", MAIN_PORT);

  // ---- genuine database outage: private mongod that we kill ----
  section(`START private throwaway mongod on port ${OUTAGE_MONGO_PORT} (dbpath ${OUTAGE_DBPATH}); the shared MongoDB on 27017 is not touched`);
  await rm(OUTAGE_DBPATH, { recursive: true, force: true });
  await mkdir(OUTAGE_DBPATH, { recursive: true });
  const mongod = spawn("mongod", ["--port", String(OUTAGE_MONGO_PORT), "--dbpath", OUTAGE_DBPATH, "--bind_ip", "127.0.0.1", "--quiet"], { stdio: "ignore" });
  liveChildren.add(mongod);
  for (let i = 0; i < 50; i += 1) {
    try {
      await run("mongosh", ["--quiet", `mongodb://127.0.0.1:${OUTAGE_MONGO_PORT}`, "--eval", "db.adminCommand({ ping: 1 }).ok"]);
      break;
    } catch {
      await sleep(200);
    }
  }
  logText.push(`(evidence runner: private mongod pid ${mongod.pid} is up)`);
  const { child: outageServer } = await startServer(`outage server on ${OUTAGE_PORT} using the private mongod`, {
    PORT: String(OUTAGE_PORT),
    MONGO_URI: OUTAGE_URI,
    MONGO_SERVER_SELECTION_TIMEOUT_MS: "3000",
  });
  await step({
    name: "Outage server: successful turn while its database is up",
    acceptance: "Database unavailable (setup): works while MongoDB is up",
    port: OUTAGE_PORT,
    path: "/api/tutor/chat",
    body: { conversationId: ID_D, prompt: JS },
    expect: 200,
    db: () => dbSnapshot("db-07-outage-db-before-kill.txt", "Private outage database before mongod is killed", ID_D, OUTAGE_URI),
    checks: [dbIs({ conversations: 1, messages: 2, focus: { conversations: 1, messages: 2 } }, "private DB: 1 conversation, 2 messages")],
  });
  section(`KILL private mongod pid ${mongod.pid} (database becomes unavailable; the API process keeps running)`);
  mongod.stoppedByRunner = true;
  mongod.kill("SIGKILL");
  await once(mongod, "exit").catch(() => {});
  liveChildren.delete(mongod);
  await sleep(500);
  await step({
    name: "Database unavailable: chat",
    acceptance: "Database unavailable: controlled HTTP 500; no false success",
    port: OUTAGE_PORT,
    path: "/api/tutor/chat",
    body: { conversationId: ID_D, prompt: WHICH },
    expect: 500,
    checks: [
      (r) => ({ name: "body is the controlled database error", pass: r?.error === "Database operation failed. Please try again later." }),
      (_r, ctx) => ({ name: "no model call (history read failed first)", pass: !ctx.lines.some((l) => l.includes("[llm] input")) }),
      logHas(/\[database\] POST \/api\/tutor\/chat: read history failed -> 500/, "log: read history failed -> 500"),
    ],
  });
  await step({ name: "Database unavailable: list", acceptance: "Database unavailable: controlled HTTP 500", method: "GET", port: OUTAGE_PORT, path: "/api/conversations", expect: 500 });
  await step({ name: "Database unavailable: read messages", acceptance: "Database unavailable: controlled HTTP 500", method: "GET", port: OUTAGE_PORT, path: `/api/conversations/${ID_D}/messages`, expect: 500 });
  await step({
    name: "Database unavailable: health",
    acceptance: "Process still alive, reports the database state",
    method: "GET",
    port: OUTAGE_PORT,
    path: "/health",
    expect: 200,
    checks: [(r) => ({ name: "database is not 'connected'", pass: r?.database !== "connected" })],
  });
  await stopServer(outageServer, "outage server", OUTAGE_PORT);

  section("START a server whose MongoDB is unreachable at boot (expected to refuse to start)");
  const boot = await startServer("server with unreachable MONGO_URI", { PORT: String(OUTAGE_PORT), MONGO_URI: OUTAGE_URI, MONGO_SERVER_SELECTION_TIMEOUT_MS: "2000" }, { expectExit: true });
  results.push({
    n: results.length + 1,
    name: "Startup with MongoDB down",
    acceptance: "Database unavailable at boot: server refuses to start (no false availability)",
    method: "START",
    path: "node src/server.js",
    port: OUTAGE_PORT,
    requestBody: null,
    status: `exit ${boot.exitCode}`,
    expectStatus: "exit 1",
    statusOk: boot.exitCode === 1,
    attempts: 1,
    response: null,
    modelInput: null,
    modelInputPreview: [],
    dbAfter: null,
    serverLogLines: (boot.lines ?? []).map((l) => l.replace(/^\S+ /, "")),
    checks: [{ name: "log explains the connection failure", pass: (boot.lines ?? []).some((l) => l.includes("cannot connect to MongoDB")) }],
  });
  console.log(`${boot.exitCode === 1 ? "PASS" : "FAIL"} #${results.length} startup with MongoDB down: exit ${boot.exitCode}`);
  await rm(OUTAGE_DBPATH, { recursive: true, force: true });

  // ---- final state + indexes of the real database ----
  await dbSnapshot("db-08-final.txt", "Final state of w3_tutor_memory after the evidence run", ID_A);
  const { stdout: idx } = await run("mongosh", ["--quiet", MONGO_URI, "--eval", "printjson(db.messages.getIndexes().map(i => ({ name: i.name, key: i.key }))); printjson(db.conversations.getIndexes().map(i => ({ name: i.name, key: i.key })))"]);
  await writeFile(path.join(EVIDENCE, "db-indexes.txt"), `# mongosh --quiet ${MONGO_URI} --eval 'db.messages.getIndexes(); db.conversations.getIndexes()'\n${idx}`);

  const generatedAt = new Date().toISOString();
  const passed = results.filter((r) => r.statusOk && r.checks.every((c) => c.pass)).length;
  await writeFile(
    path.join(EVIDENCE, "transcript-live.json"),
    JSON.stringify({ app: "w3-03-persistent-conversation-memory", label: "live", model, generatedAt, database: "w3_tutor_memory", ids: { A: ID_A, B: ID_B, C: ID_C, D: ID_D }, summary: { steps: results.length, passed }, dbFiles, results }, null, 2) + "\n"
  );
  await writeFile(path.join(EVIDENCE, "server-log-live.txt"), logText.join("\n") + "\n");
  await updateReadme(generatedAt, model);
  console.log(`\n${passed}/${results.length} steps passed. Evidence written to ${EVIDENCE}`);
}

function short(value, max = 110) {
  const t = typeof value === "string" ? value : JSON.stringify(value);
  const one = String(t ?? "").replace(/\s+/g, " ").trim();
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
    `Live run: ${generatedAt}, model \`${model}\`, local MongoDB 8.0 (\`w3_tutor_memory\`), ${results.length} steps across 5 server processes. Generated by \`server/scripts/live-evidence.js\`.`,
    "",
    "| # | Scenario | Brief row / purpose | HTTP | Model input (roles) | DB after (conv / msgs) | Result | Checks |",
    "|---|---|---|---|---|---|---|---|",
    ...results.map((r) => {
      const checks = r.checks.length ? `${r.checks.filter((c) => c.pass).length}/${r.checks.length} pass` : "-";
      const rolesText = r.modelInput ? `${r.modelInput.messages}: ${r.modelInput.roles.join(",")}` : "(no model call)";
      const dbText = r.dbAfter ? `${r.dbAfter.conversations} / ${r.dbAfter.messages}` : "-";
      let shown = r.response;
      if (shown && typeof shown === "object" && !Array.isArray(shown)) shown = shown.response ?? shown.error ?? shown;
      if (Array.isArray(shown)) shown = shown.map((c) => `${c.id.slice(0, 8)}: ${c.title}`).join("; ");
      if (r.response?.messages) shown = `${r.response.messages.length} messages: ${r.response.messages.map((m) => m.role[0]).join("")}`;
      return `| ${r.n} | ${short(r.name, 60)} | ${short(r.acceptance, 70)} | ${r.status}${r.statusOk ? "" : ` (expected ${r.expectStatus})`} | ${rolesText} | ${dbText} | ${short(shown ?? "(no body)", 100)} | ${checks} |`;
    }),
    "",
    "<details><summary>Full requests and responses (live)</summary>",
    "",
  ];
  for (const r of results) {
    if (r.method === "START") {
      lines.push(`##### ${r.n}. ${r.name} - ${r.status}`, "", "```text", ...r.serverLogLines, "```", "");
      continue;
    }
    const curl =
      r.method === "GET"
        ? `curl -s http://localhost:${r.port}${r.path}`
        : r.method === "DELETE"
          ? `curl -i -X DELETE http://localhost:${r.port}${r.path}`
          : `curl -s -X POST http://localhost:${r.port}${r.path} \\\n  -H 'Content-Type: application/json' \\\n  -d '${r.requestBody}'`;
    lines.push(`##### ${r.n}. ${r.name} - HTTP ${r.status}`, "", "```bash", curl, "```", "");
    lines.push("```json", r.response === null ? "(204 No Content)" : JSON.stringify(r.response, null, 2), "```", "");
    if (r.modelInput) lines.push(`Model input: ${r.modelInput.messages} messages (\`${r.modelInput.roles.join(", ")}\`), history loaded from MongoDB: ${r.modelInput.history}.`, "");
    if (r.dbAfter) lines.push(`Database after the step (mongosh): ${r.dbAfter.conversations} conversation(s), ${r.dbAfter.messages} message(s).`, "");
    if (r.checks.length) lines.push(`Checks: ${r.checks.map((c) => `${c.pass ? "PASS" : "FAIL"} ${c.name}`).join("; ")}`, "");
  }
  lines.push("</details>");
  const block = `<!-- EVIDENCE:START -->\n\n${lines.join("\n")}\n\n<!-- EVIDENCE:END -->`;
  await writeFile(readmePath, readme.replace(/<!-- EVIDENCE:START -->[\s\S]*<!-- EVIDENCE:END -->/, block));
}

main().catch(async (err) => {
  console.error("Evidence run failed:", err);
  for (const child of liveChildren) child.kill("SIGTERM");
  await writeFile(path.join(EVIDENCE, "server-log-live.txt"), logText.join("\n") + `\n(evidence runner: run aborted: ${err.message})\n`);
  process.exit(1);
});
