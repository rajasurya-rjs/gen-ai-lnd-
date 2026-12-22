import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { createCareerAgent } from "../src/agent/careerAgent.js";
import { createSearchTool, QuietTavilySearchAPIWrapper } from "../src/tools/searchTool.js";
import { buildCareerSystemPrompt, buildMoreResearchMessage, MIN_SEARCHES } from "../src/prompts/careerPrompt.js";
import { distinctSearchQueries, SEARCH_FAILURE_NOTICE } from "../src/services/careerService.js";
import { request, createMemoryLogger } from "./helpers/http.js";
import { ScriptedChatModel, callTools, answer } from "./helpers/scriptedModel.js";

/** Fake Tavily HTTP layer (real TavilySearch tool + real createAgent loop, no network). */
function fakeTavily({ fail = false, host = () => "jobs.example.in" } = {}) {
  const queries = [];
  return {
    queries,
    async rawResults({ query }) {
      queries.push(query);
      if (fail) throw new Error("Error 401: Unauthorized: missing or invalid API key.");
      const slug = query.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      return { query, results: [{ url: `https://${host(query)}/${slug}`, title: `Jobs for ${query}`, content: "Node.js, SQL, Docker", score: 0.9 }] };
    },
  };
}

function setup(script, tavilyOptions) {
  const model = new ScriptedChatModel(script);
  const tavily = fakeTavily(tavilyOptions);
  const logger = createMemoryLogger();
  const agent = createCareerAgent({
    model,
    searchTool: createSearchTool({ apiWrapper: tavily, maxResults: 5 }),
    systemPrompt: buildCareerSystemPrompt(new Date("2026-12-11")),
  });
  return { model, tavily, logger, app: createApp({ agent, logger, timeoutMs: 5000 }) };
}

const profile = { targetRole: "Backend Developer", currentSkills: ["JavaScript", "Node.js"], experienceLevel: "Fresher", location: "India" };
const search = (...queries) => callTools(...queries.map((query) => ["tavily_search", { query }]));
const humanTexts = (messages) => messages.filter((m) => m.type === "human").map((m) => m.content);

test("two distinct searches in the first turn: no follow-up research turn", async () => {
  const { model, tavily, logger, app } = setup([
    search("backend developer fresher requirements India 2026", "backend developer skills employers want India"),
    answer("1. Current market requirements\n- SQL (jobs.example.in)\n6. Sources\n- https://jobs.example.in/backend-developer-skills-employers-want-india"),
  ]);
  const res = await request(app, { path: "/career/analyze", body: profile });
  assert.equal(res.status, 200);
  assert.equal(tavily.queries.length, 2);
  assert.equal(model.received.length, 2); // tool request turn + final answer turn
  const log = logger.lines.join("\n");
  assert.doesNotMatch(log, /re-prompting/);
  assert.match(log, /\[search\] distinct queries \(2\)/);
});

test("only one search: the agent is re-prompted once, searches again and its rewritten answer is returned", async () => {
  const { model, tavily, logger, app } = setup([
    search("backend developer fresher requirements India 2026"),
    answer("FIRST ANSWER https://jobs.example.in/backend-developer-fresher-requirements-india-2026"),
    search("backend developer skills employers want India"),
    answer("SECOND ANSWER https://jobs.example.in/backend-developer-skills-employers-want-india"),
  ]);
  const res = await request(app, { path: "/career/analyze", body: profile });
  assert.equal(res.status, 200);
  assert.match(res.body.response, /^SECOND ANSWER/);
  assert.deepEqual(tavily.queries, ["backend developer fresher requirements India 2026", "backend developer skills employers want India"]);
  // The follow-up turn continues the same conversation and names the earlier query.
  const followUp = humanTexts(model.received[2]).at(-1);
  assert.match(followUp, /you ran 1 distinct tavily_search query \("backend developer fresher requirements India 2026"\); at least 2/);
  assert.ok(model.received[2].some((m) => m.type === "tool"), "earlier tool results are kept in the conversation");
  const log = logger.lines.join("\n");
  assert.match(log, /\[search\] only 1 distinct search\(es\) \(minimum 2\); re-prompting/);
  assert.match(log, /\[search\] distinct queries \(2\)/);
  assert.match(log, /\[search\] 2 search\(es\): 2 ok, 0 failed, 2 unique URL/);
});

test("a repeated identical query does not count as a second search", async () => {
  const { tavily, logger, app } = setup([
    search("Backend developer India", "backend  developer india"),
    answer("A"),
    search("backend developer job description skills"),
    answer("B https://jobs.example.in/backend-developer-job-description-skills"),
  ]);
  const res = await request(app, { path: "/career/analyze", body: profile });
  assert.equal(res.status, 200);
  assert.equal(tavily.queries.length, 3);
  assert.match(logger.lines.join("\n"), /only 1 distinct search/);
});

test("if the follow-up research turn returns nothing, the first answer is kept and the shortfall is logged", async () => {
  const { logger, app } = setup([search("backend India"), answer("ONLY ANSWER https://jobs.example.in/backend-india"), answer("")]);
  const res = await request(app, { path: "/career/analyze", body: profile });
  assert.equal(res.status, 200);
  assert.match(res.body.response, /^ONLY ANSWER/);
  const log = logger.lines.join("\n");
  assert.match(log, /follow-up research turn failed .*keeping the first answer/);
  assert.match(log, /still 1 distinct search\(es\) after the re-prompt/);
});

test("search failure: the follow-up search also fails and the answer still carries the disclosure", async () => {
  const { tavily, app } = setup(
    [search("backend India"), answer("Search failed."), search("backend skills employers want India"), answer("Search failed again; general guidance only.")],
    { fail: true }
  );
  const res = await request(app, { path: "/career/analyze", body: profile });
  assert.equal(res.status, 200);
  assert.equal(tavily.queries.length, 2);
  assert.ok(res.body.response.startsWith(SEARCH_FAILURE_NOTICE));
  assert.match(res.body.response, /general guidance only/);
});

test("a cited domain whose page the answer did not list gets its retrieved URL appended", async () => {
  const { logger, app } = setup(
    [
      search("backend developer fresher requirements India", "backend developer skills India"),
      answer("1. Current market requirements\n- SQL (jobs.example.in, careers.example.com)\n6. Sources\n- Jobs - https://jobs.example.in/backend-developer-fresher-requirements-india"),
    ],
    { host: (q) => (q.includes("skills") ? "careers.example.com" : "jobs.example.in") }
  );
  const res = await request(app, { path: "/career/analyze", body: profile });
  assert.equal(res.status, 200);
  assert.match(res.body.response, /\n\nAlso retrieved \(cited above by domain\):\n- https:\/\/careers\.example\.com\/backend-developer-skills-india$/);
  assert.match(logger.lines.join("\n"), /\[grounding\] appended 1 retrieved URL\(s\) for cited domains/);
});

test("distinctSearchQueries ignores other tools, blanks, case and spacing", () => {
  const calls = [
    { name: "tavily_search", args: { query: "React jobs Pune" } },
    { name: "tavily_search", args: { query: " react  JOBS pune " } },
    { name: "other_tool", args: { query: "x" } },
    { name: "tavily_search", args: { query: "  " } },
    { name: "tavily_search", args: { query: "React skills" } },
  ];
  assert.deepEqual(distinctSearchQueries(calls), ["React jobs Pune", "React skills"]);
});

test("prompt states the minimum and the follow-up message carries no profile data", () => {
  assert.equal(MIN_SEARCHES, 2);
  assert.match(buildCareerSystemPrompt(new Date("2026-12-11")), /Run at least 2 \(at most 4\) DIFFERENT focused searches/);
  const msg = buildMoreResearchMessage([]);
  assert.match(msg, /you ran 0 distinct tavily_search queries \(none\)/);
  assert.doesNotMatch(msg, /student_profile/);
});

test("QuietTavilySearchAPIWrapper: concise error, no Response dump on the console, key only in the header", async () => {
  const fakeKey = ["tv", "ly-"].join("") + "x".repeat(20);
  const wrapper = new QuietTavilySearchAPIWrapper({ tavilyApiKey: fakeKey });
  const originalFetch = globalThis.fetch;
  const originalLog = console.log;
  const printed = [];
  let sent;
  globalThis.fetch = async (url, init) => {
    sent = { url, init };
    return new Response(JSON.stringify({ detail: { error: "Unauthorized: missing or invalid API key." } }), { status: 401, statusText: "Unauthorized" });
  };
  console.log = (...a) => printed.push(a);
  try {
    await assert.rejects(wrapper.rawResults({ query: "q", maxResults: 2 }), { message: "Error 401: Unauthorized: missing or invalid API key." });
  } finally {
    globalThis.fetch = originalFetch;
    console.log = originalLog;
  }
  assert.equal(printed.length, 0);
  assert.equal(sent.url, "https://api.tavily.com/search");
  assert.deepEqual(JSON.parse(sent.init.body), { query: "q", max_results: 2, client_source: "langchain-js" });
  assert.ok(!sent.init.body.includes(fakeKey));
});

test("QuietTavilySearchAPIWrapper returns the JSON body on success", async () => {
  const wrapper = new QuietTavilySearchAPIWrapper({ tavilyApiKey: "k" });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ query: "q", results: [] }), { status: 200 });
  try {
    assert.deepEqual(await wrapper.rawResults({ query: "q" }), { query: "q", results: [] });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
