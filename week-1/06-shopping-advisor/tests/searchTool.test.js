import { test } from "node:test";
import assert from "node:assert/strict";
import { TavilySearch } from "@langchain/tavily";
import { createSearchTool, QuietTavilySearchAPIWrapper } from "../src/tools/searchTool.js";

const wrapper = (impl) => ({ rawResults: impl });

test("is a TavilySearch named tavily_search with the configured options", () => {
  const tool = createSearchTool({ apiWrapper: wrapper(async () => ({})), maxResults: 5 });
  assert.ok(tool instanceof TavilySearch);
  assert.equal(tool.name, "tavily_search");
  assert.equal(tool.maxResults, 5);
  assert.equal(tool.topic, "general");
});

test("returns compact results with domain; drops Tavily ids, scores and raw content", async () => {
  const tool = createSearchTool({
    apiWrapper: wrapper(async ({ query }) => ({
      query,
      request_id: "abc",
      results: [{ id: "349915-00", url: "https://www.glassdoor.co.in/Job/x", title: "Jobs", content: "React, Git", score: 0.8, raw_content: "long" }],
    })),
  });
  const out = await tool.invoke({ query: "frontend jobs" });
  assert.deepEqual(out, {
    query: "frontend jobs",
    results: [{ title: "Jobs", url: "https://www.glassdoor.co.in/Job/x", domain: "glassdoor.co.in", content: "React, Git" }],
  });
});

test("search errors pass through as { error } for the agent to disclose", async () => {
  const tool = createSearchTool({ apiWrapper: wrapper(async () => { throw new Error("Error 401: Unauthorized"); }) });
  assert.match((await tool.invoke({ query: "x" })).error, /401/);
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
