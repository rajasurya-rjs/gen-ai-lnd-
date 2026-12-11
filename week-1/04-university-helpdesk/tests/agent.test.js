import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { createHelpdeskAgent } from "../src/agent/helpdeskAgent.js";
import { request, createMemoryLogger } from "./helpers/http.js";
import { ScriptedChatModel, callTools, answer } from "./helpers/scriptedModel.js";

/** Real createAgent + real tool, scripted model. */
function setup(script) {
  const model = new ScriptedChatModel(script);
  const logger = createMemoryLogger();
  const app = createApp({ agent: createHelpdeskAgent({ model }), logger, timeoutMs: 5000 });
  return { model, logger, app };
}

const toolResultsSeenByModel = (model) =>
  model.received.at(-1).filter((m) => m.type === "tool").map((m) => JSON.parse(m.content));

test("the agent registers the custom tool and the model sees its result", async () => {
  const { model, logger, app } = setup([
    callTools(["get_university_information", { topic: "attendance" }]),
    answer("The minimum is 75%, so 70% is below the requirement."),
  ]);
  const res = await request(app, { path: "/helpdesk/chat", body: { prompt: "Is 70% attendance enough?" } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { response: "The minimum is 75%, so 70% is below the requirement." });
  assert.deepEqual(model.boundToolNames, ["get_university_information"]);
  assert.deepEqual(toolResultsSeenByModel(model), [
    { found: true, topic: "attendance", information: "Students must maintain a minimum attendance of 75%." },
  ]);
  const log = logger.lines.join("\n");
  assert.match(log, /\[tool:start\] get_university_information args=\{"topic":"attendance"\}/);
  assert.match(log, /\[tool:end\] {3}get_university_information -> .*75%/);
});

test("multi-topic question: two tool executions in one run", async () => {
  const { model, logger, app } = setup([
    callTools(["get_university_information", { topic: "examination" }], ["get_university_information", { topic: "fees" }]),
    answer("Exams begin on December 15 and fees are due by December 5."),
  ]);
  const res = await request(app, { path: "/helpdesk/chat", body: { prompt: "When are exams and fees due?" } });
  assert.equal(res.status, 200);
  assert.deepEqual(
    toolResultsSeenByModel(model).map((r) => r.topic),
    ["examination", "fees"]
  );
  assert.equal(logger.lines.filter((l) => l.includes("[tool:start]")).length, 2);
});

test("missing information: the tool reports not found", async () => {
  const { model, app } = setup([
    callTools(["get_university_information", { topic: "hostel wifi" }]),
    answer("That information is not available in the helpdesk records."),
  ]);
  const res = await request(app, { path: "/helpdesk/chat", body: { prompt: "What is the hostel Wi-Fi password?" } });
  assert.equal(res.status, 200);
  assert.equal(toolResultsSeenByModel(model)[0].found, false);
});

test("raw tool messages never reach the client", async () => {
  const { app } = setup([callTools(["get_university_information", { topic: "library" }]), answer("Yes, it is open until 10 PM.")]);
  const res = await request(app, { path: "/helpdesk/chat", body: { prompt: "Can I enter the library at 9 PM?" } });
  assert.deepEqual(Object.keys(res.body), ["response"]);
  assert.doesNotMatch(res.text, /"found"|tool_call|get_university_information/);
});

test("schema-invalid tool call is rejected and logged, agent still answers", async () => {
  const { logger, app } = setup([callTools(["get_university_information", { topic: 5 }]), answer("Please rephrase your question.")]);
  const res = await request(app, { path: "/helpdesk/chat", body: { prompt: "?" } });
  assert.equal(res.status, 200);
  assert.match(logger.lines.join("\n"), /\[tool:rejected\] get_university_information/);
});

test("502 when the model fails", async () => {
  const { app } = setup([new Error("503 UNAVAILABLE")]);
  const res = await request(app, { path: "/helpdesk/chat", body: { prompt: "When must I pay fees?" } });
  assert.equal(res.status, 502);
  assert.doesNotMatch(res.body.error, /UNAVAILABLE/);
});

test("502 when the final answer is empty", async () => {
  const { app } = setup([callTools(["get_university_information", { topic: "fees" }]), answer("  ")]);
  const res = await request(app, { path: "/helpdesk/chat", body: { prompt: "When must I pay fees?" } });
  assert.equal(res.status, 502);
});

test("502 when the agent exceeds its step limit (tool loop)", async () => {
  const loop = Array.from({ length: 20 }, () => callTools(["get_university_information", { topic: "fees" }]));
  const { app } = setup(loop);
  const res = await request(app, { path: "/helpdesk/chat", body: { prompt: "fees" } });
  assert.equal(res.status, 502);
});

for (const [name, body] of [
  ["missing prompt", {}],
  ["empty prompt", { prompt: "" }],
  ["whitespace prompt", { prompt: "   " }],
  ["non-string prompt", { prompt: 123 }],
  ["too long prompt", { prompt: "a".repeat(2001) }],
]) {
  test(`400: ${name} (model never called)`, async () => {
    const { model, app } = setup([answer("unused")]);
    const res = await request(app, { path: "/helpdesk/chat", body });
    assert.equal(res.status, 400);
    assert.equal(res.body.details[0].field, "prompt");
    assert.equal(model.received.length, 0);
  });
}

test("400 malformed JSON, 404 unknown route", async () => {
  const { app } = setup([answer("unused")]);
  assert.equal((await request(app, { path: "/helpdesk/chat", rawBody: '{"prompt":' })).status, 400);
  assert.equal((await request(app, { path: "/helpdesk", body: { prompt: "hi" } })).status, 404);
});
