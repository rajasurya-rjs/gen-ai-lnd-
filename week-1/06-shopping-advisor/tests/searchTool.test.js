import { test } from "node:test";
import assert from "node:assert/strict";
import { TavilySearch } from "@langchain/tavily";
import { createSearchTool } from "../src/tools/searchTool.js";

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
