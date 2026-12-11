import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { createExpenseAgent } from "../src/agent/expenseAgent.js";
import { createExpenseStore } from "../src/data/expenseStore.js";
import { createExpenseTools } from "../src/tools/expenseTools.js";
import { request, createMemoryLogger } from "./helpers/http.js";
import { ScriptedChatModel, callTools, answer } from "./helpers/scriptedModel.js";

function setup(script) {
  const model = new ScriptedChatModel(script);
  const store = createExpenseStore();
  const logger = createMemoryLogger();
  const agent = createExpenseAgent({ model, tools: createExpenseTools(store) });
  return { model, store, logger, app: createApp({ agent, logger, timeoutMs: 5000 }) };
}
const toolResults = (model) => model.received.at(-1).filter((m) => m.type === "tool").map((m) => ({ name: m.name, ...JSON.parse(m.content) }));

test("combined question: two tools executed in one run, only final text returned", async () => {
  const { model, logger, app } = setup([
    callTools(["get_expense_breakdown", {}], ["get_budget_status", {}]),
    answer("Shopping is highest at INR 5,500. You have spent INR 13,500 of INR 20,000, leaving INR 6,500."),
  ]);
  const res = await request(app, { path: "/expenses/chat", body: { prompt: "Where am I spending the most money and how much budget is left?" } });
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.body), ["response"]);
  assert.deepEqual(model.boundToolNames, ["get_total_expenses", "get_category_expenses", "get_expense_breakdown", "get_budget_status", "add_expense"]);
  const [breakdown, budget] = toolResults(model);
  assert.deepEqual(breakdown.highestCategories, ["shopping"]);
  assert.equal(budget.remaining, 6500);
  const log = logger.lines.join("\n");
  assert.match(log, /\[tool:start\] get_expense_breakdown/);
  assert.match(log, /\[tool:start\] get_budget_status/);
  assert.match(log, /\[grounding\] every INR amount in the answer is traceable/);
});

test("grounding warning when the answer contains an amount no tool produced", async () => {
  const { logger, app } = setup([callTools(["get_total_expenses", {}]), answer("You spent INR 14,000.")]);
  await request(app, { path: "/expenses/chat", body: { prompt: "How much have I spent?" } });
  assert.match(logger.lines.join("\n"), /\[grounding\] answer mentions amounts not found in any tool result: 14000/);
});

test("bonus: add_expense without allowExpenseChanges does not modify data", async () => {
  const { model, store, app } = setup([callTools(["add_expense", { category: "food", amount: 300 }]), answer("Nothing was saved; please confirm.")]);
  const res = await request(app, { path: "/expenses/chat", body: { prompt: "Add 300 for food" } });
  assert.equal(res.status, 200);
  assert.equal(toolResults(model)[0].status, "authorization_required");
  assert.equal(store.list().length, 10);
});

test("bonus: add_expense with allowExpenseChanges=true writes to the in-memory store", async () => {
  const { model, store, app } = setup([callTools(["add_expense", { category: "food", amount: 300 }]), answer("Added INR 300 to food.")]);
  const res = await request(app, { path: "/expenses/chat", body: { prompt: "Add 300 for food", allowExpenseChanges: true } });
  assert.equal(res.status, 200);
  assert.equal(toolResults(model)[0].added, true);
  assert.equal(store.list().length, 11);
});

test("400: invalid bodies never reach the model", async () => {
  for (const body of [{}, { prompt: "" }, { prompt: "  " }, { prompt: 5 }, { prompt: "hi", allowExpenseChanges: "true" }]) {
    const { model, app } = setup([answer("unused")]);
    const res = await request(app, { path: "/expenses/chat", body });
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(model.received.length, 0);
  }
});

test("502 on model failure and on empty final answer", async () => {
  assert.equal((await request(setup([new Error("boom")]).app, { path: "/expenses/chat", body: { prompt: "total?" } })).status, 502);
  assert.equal((await request(setup([callTools(["get_total_expenses", {}]), answer("")]).app, { path: "/expenses/chat", body: { prompt: "total?" } })).status, 502);
});

test("400 malformed JSON, 404 unknown route", async () => {
  const { app } = setup([answer("unused")]);
  assert.equal((await request(app, { path: "/expenses/chat", rawBody: "{bad" })).status, 400);
  assert.equal((await request(app, { method: "GET", path: "/expenses" })).status, 404);
});
