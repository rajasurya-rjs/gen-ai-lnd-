import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { createCareerAgent } from "../src/agent/careerAgent.js";
import { createSearchTool } from "../src/tools/searchTool.js";
import { buildCareerSystemPrompt } from "../src/prompts/careerPrompt.js";
import { SEARCH_FAILURE_NOTICE } from "../src/services/careerService.js";
import { request, createMemoryLogger } from "./helpers/http.js";
import { ScriptedChatModel, callTools, answer } from "./helpers/scriptedModel.js";

/** Fake Tavily HTTP layer: the real TavilySearch tool runs, only the network call is replaced. */
function fakeTavily({ fail = false } = {}) {
  const queries = [];
  return {
    queries,
    async rawResults({ query }) {
      queries.push(query);
      if (fail) throw new Error("Request failed with status code 401");
      return {
        query,
        results: [
          { url: "https://jobs.example.in/backend-fresher", title: "Backend Developer Fresher", content: "Node.js, SQL, REST APIs, Docker", score: 0.9 },
          { url: "https://careers.example.com/backend", title: "Backend roles", content: "Testing, cloud basics", score: 0.8 },
        ],
      };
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

const profile = { targetRole: "Backend Developer", currentSkills: ["JavaScript", "Node.js", "Express", "MongoDB"], experienceLevel: "Fresher", location: "India" };
const search = (query) => callTools(["tavily_search", { query }]);

test("search runs, profile reaches the model as data, final text returned", async () => {
  const { model, tavily, logger, app } = setup([
    search("Backend Developer fresher job requirements India 2026"),
    answer("1. Current market requirements\n- SQL and REST APIs [1]\n...\n6. Sources\n[1] Backend Developer Fresher - https://jobs.example.in/backend-fresher"),
  ]);
  const res = await request(app, { path: "/career/analyze", body: profile });
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.body), ["response"]);
  assert.match(res.body.response, /https:\/\/jobs\.example\.in\/backend-fresher/);
  assert.deepEqual(tavily.queries, ["Backend Developer fresher job requirements India 2026"]);
  assert.deepEqual(model.boundToolNames, ["tavily_search"]);
  const firstTurn = model.received[0].map((m) => m.content).join("\n");
  assert.match(firstTurn, /<student_profile>[\s\S]*"location": "India"[\s\S]*<\/student_profile>/);
  assert.match(firstTurn, /Roadmap length: 4 weeks/);
  const log = logger.lines.join("\n");
  assert.match(log, /\[tool:start\] tavily_search args=.*India/);
  assert.match(log, /\[search\] 1 search\(es\): 1 ok, 0 failed, 2 unique URL\(s\)/);
});

test("invented links are removed; retrieved ones are kept", async () => {
  const { app, logger } = setup([
    search("backend skills"),
    answer("Sources: https://jobs.example.in/backend-fresher and https://totally-made-up.example/123 and [Report](https://fake.example/r)"),
  ]);
  const res = await request(app, { path: "/career/analyze", body: profile });
  assert.equal(res.status, 200);
  assert.match(res.body.response, /https:\/\/jobs\.example\.in\/backend-fresher/);
  assert.doesNotMatch(res.body.response, /made-up|fake\.example/);
  assert.match(res.body.response, /Report \(unverified link removed\)/);
  assert.match(logger.lines.join("\n"), /\[grounding\] removed 2 link/);
});

test("retrieved sources are appended if the answer cites none", async () => {
  const { app } = setup([search("backend skills"), answer("Roadmap without links.")]);
  const res = await request(app, { path: "/career/analyze", body: profile });
  assert.match(res.body.response, /Sources retrieved during research:\n\[1\] https:\/\/jobs\.example\.in\/backend-fresher\n\[2\] https:\/\/careers\.example\.com\/backend/);
});

test("search failure is disclosed (and the failure reaches the model as a tool result)", async () => {
  const { model, logger, app } = setup([search("AI engineer skills Germany"), answer("I could not retrieve current postings. General plan: ...")], { fail: true });
  const res = await request(app, { path: "/career/analyze", body: { ...profile, targetRole: "AI Engineer", currentSkills: [], location: "Germany" } });
  assert.equal(res.status, 200);
  assert.ok(res.body.response.startsWith(SEARCH_FAILURE_NOTICE));
  const toolMsg = model.received.at(-1).find((m) => m.type === "tool");
  assert.match(toolMsg.content, /"error"/);
  assert.match(logger.lines.join("\n"), /\[search\] failure: .*401/);
});

test("no search at all is also disclosed", async () => {
  const { app } = setup([answer("Learn things.")]);
  const res = await request(app, { path: "/career/analyze", body: profile });
  assert.ok(res.body.response.startsWith(SEARCH_FAILURE_NOTICE));
});

test("empty skills = beginner; bonus weeksAvailable changes the roadmap length", async () => {
  const { model, app } = setup([search("q"), answer("plan https://jobs.example.in/backend-fresher")]);
  await request(app, { path: "/career/analyze", body: { ...profile, currentSkills: [], weeksAvailable: 8 } });
  const firstTurn = model.received[0].map((m) => m.content).join("\n");
  assert.match(firstTurn, /complete beginner/);
  assert.match(firstTurn, /Roadmap length: 8 weeks \(the student's available time\)/);
});

test("502 on model failure and empty final answer", async () => {
  assert.equal((await request(setup([new Error("quota")]).app, { path: "/career/analyze", body: profile })).status, 502);
  assert.equal((await request(setup([search("q"), answer("")]).app, { path: "/career/analyze", body: profile })).status, 502);
});

const invalid = [
  ["missing targetRole", { ...profile, targetRole: undefined }, "targetRole"],
  ["blank targetRole", { ...profile, targetRole: "  " }, "targetRole"],
  ["currentSkills not an array", { ...profile, currentSkills: "JavaScript, Node.js" }, "currentSkills"],
  ["currentSkills with a number", { ...profile, currentSkills: ["JavaScript", 5] }, "currentSkills.1"],
  ["currentSkills with empty string", { ...profile, currentSkills: [""] }, "currentSkills.0"],
  ["missing location", { ...profile, location: undefined }, "location"],
  ["numeric experienceLevel", { ...profile, experienceLevel: 1 }, "experienceLevel"],
  ["weeksAvailable 0", { ...profile, weeksAvailable: 0 }, "weeksAvailable"],
  ["weeksAvailable decimal", { ...profile, weeksAvailable: 2.5 }, "weeksAvailable"],
  ["weeksAvailable string", { ...profile, weeksAvailable: "6" }, "weeksAvailable"],
];
for (const [name, body, field] of invalid) {
  test(`400: ${name}`, async () => {
    const { model, tavily, app } = setup([answer("unused")]);
    const res = await request(app, { path: "/career/analyze", body });
    assert.equal(res.status, 400);
    assert.ok(res.body.details.some((d) => d.field === field), JSON.stringify(res.body.details));
    assert.equal(model.received.length, 0);
    assert.equal(tavily.queries.length, 0);
  });
}

test("empty skills array is allowed; duplicate skills are collapsed", async () => {
  const { model, app } = setup([search("q"), answer("ok https://jobs.example.in/backend-fresher")]);
  const res = await request(app, { path: "/career/analyze", body: { ...profile, currentSkills: ["React", "react", " React "] } });
  assert.equal(res.status, 200);
  assert.match(model.received[0].map((m) => m.content).join("\n"), /"currentSkills": \[\n\s+"React"\n\s+\]/);
});

test("400 malformed JSON, 404 unknown route", async () => {
  const { app } = setup([answer("unused")]);
  assert.equal((await request(app, { path: "/career/analyze", rawBody: "{" })).status, 400);
  assert.equal((await request(app, { path: "/career", body: profile })).status, 404);
});

test("after a failed search, invented domain citations are stripped", async () => {
  const { logger, app } = setup([search("q"), answer("1. Current market requirements\n- Git is required (naukri.com)\n- SQL (indeed.com, glassdoor.com)")], { fail: true });
  const res = await request(app, { path: "/career/analyze", body: profile });
  assert.doesNotMatch(res.body.response, /naukri|indeed|glassdoor/);
  assert.match(res.body.response, /- Git is required\n- SQL$/);
  assert.match(logger.lines.join("\n"), /\[grounding\] removed 3 cited domain/);
});
