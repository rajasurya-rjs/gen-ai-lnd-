import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { createShoppingAgent } from "../src/agent/shoppingAgent.js";
import { createSearchTool } from "../src/tools/searchTool.js";
import { SEARCH_FAILURE_NOTICE } from "../src/services/shoppingService.js";
import { request, createMemoryLogger } from "./helpers/http.js";
import { ScriptedChatModel, callTools, answer } from "./helpers/scriptedModel.js";

function fakeTavily({ fail = false } = {}) {
  const queries = [];
  return {
    queries,
    async rawResults({ query }) {
      queries.push(query);
      if (fail) throw new Error("Request failed with status code 429");
      return { query, results: [{ url: "https://shop.example.in/asus-vivobook-16", title: "ASUS Vivobook 16 (16GB/512GB)", content: "Price Rs 52,990", score: 0.9 }] };
    },
  };
}

function setup(script, tavilyOptions) {
  const model = new ScriptedChatModel(script);
  const tavily = fakeTavily(tavilyOptions);
  const logger = createMemoryLogger();
  const agent = createShoppingAgent({ model, searchTool: createSearchTool({ apiWrapper: tavily }) });
  return { model, tavily, logger, app: createApp({ agent, logger, timeoutMs: 5000 }) };
}
const chat = (app, prompt) => request(app, { path: "/shopping/chat", body: { prompt } });
const toolResults = (model) => model.received.at(-1).filter((m) => m.type === "tool").map((m) => ({ name: m.name, content: m.content }));

test("all five tools are registered with one agent", async () => {
  const { model, app } = setup([answer("An operating system manages hardware and software resources.")]);
  const res = await chat(app, "What is an operating system?");
  assert.equal(res.status, 200);
  assert.deepEqual(model.boundToolNames, ["search_product", "filter_products", "check_stock", "calculate_bundle_price", "tavily_search"]);
});

test("internal-only question: no web search, store price returned", async () => {
  const { model, tavily, logger, app } = setup([callTools(["search_product", { productName: "MacBook Air" }]), answer("Our store: MacBook Air costs INR 90,000.")]);
  const res = await chat(app, "Price of MacBook Air?");
  assert.equal(res.body.response, "Our store: MacBook Air costs INR 90,000.");
  assert.equal(JSON.parse(toolResults(model)[0].content).product.priceINR, 90000);
  assert.equal(tavily.queries.length, 0);
  assert.match(logger.lines.join("\n"), /\[sources\] internal tool calls: 1, web searches: 0/);
});

test("filter with budget + RAM: real tool output reaches the model", async () => {
  const { model, app } = setup([
    callTools(["filter_products", { category: "laptop", maxPrice: 60000, minRamGB: 16 }]),
    answer("Recommendation: ASUS Vivobook (INR 55,000, 16GB, in stock). Dell Inspiron is out of stock."),
  ]);
  await chat(app, "Recommend an available 16GB laptop within INR 60,000");
  const result = JSON.parse(toolResults(model)[0].content);
  assert.deepEqual(result.purchasableNow, ["ASUS Vivobook"]);
  assert.deepEqual(result.outOfStock, ["Dell Inspiron"]);
});

test("comparison: internal lookup + Tavily; retrieved link kept, invented link removed", async () => {
  const { tavily, logger, app } = setup([
    callTools(["search_product", { productName: "ASUS Vivobook" }], ["tavily_search", { query: "ASUS Vivobook 16GB price India" }]),
    answer("Our store: INR 55,000. Online (https://shop.example.in/asus-vivobook-16): about INR 52,990, configuration may differ. Also https://invented.example/deal"),
  ]);
  const res = await chat(app, "Compare ASUS Vivobook with online prices");
  assert.equal(res.status, 200);
  assert.deepEqual(tavily.queries, ["ASUS Vivobook 16GB price India"]);
  assert.match(res.body.response, /https:\/\/shop\.example\.in\/asus-vivobook-16/);
  assert.doesNotMatch(res.body.response, /invented\.example/);
  const log = logger.lines.join("\n");
  assert.match(log, /\[tool:start\] search_product/);
  assert.match(log, /\[tool:start\] tavily_search/);
  assert.match(log, /\[sources\] internal tool calls: 1, web searches: 1 \(1 ok, 0 failed\)/);
});

test("comparison with failed web search is disclosed", async () => {
  const { app } = setup(
    [callTools(["search_product", { productName: "ASUS Vivobook" }], ["tavily_search", { query: "ASUS Vivobook price" }]), answer("Our store: INR 55,000.")],
    { fail: true }
  );
  const res = await chat(app, "Compare ASUS Vivobook with online prices");
  assert.ok(res.body.response.startsWith(SEARCH_FAILURE_NOTICE));
});

test("bundle: multiple lookups then the bonus calculator", async () => {
  const { model, logger, app } = setup([
    callTools(["filter_products", { category: "laptop", maxPrice: 60000 }], ["filter_products", { category: "accessories" }]),
    callTools(["calculate_bundle_price", { items: [{ productName: "Lenovo IdeaPad", quantity: 1 }, { productName: "Logitech Mouse", quantity: 1 }], budget: 60000 }]),
    answer("Lenovo IdeaPad + Logitech Mouse = INR 46,500, within budget."),
  ]);
  const res = await chat(app, "I need a laptop and accessories within INR 60,000");
  assert.equal(res.status, 200);
  const bundle = JSON.parse(toolResults(model).find((t) => t.name === "calculate_bundle_price").content);
  assert.equal(bundle.totalINR, 46500);
  assert.equal(logger.lines.filter((l) => l.includes("[tool:start]")).length, 3);
});

test("400 for invalid prompts, model never called", async () => {
  for (const body of [{}, { prompt: "" }, { prompt: "  " }, { prompt: ["laptop"] }]) {
    const { model, app } = setup([answer("unused")]);
    const res = await request(app, { path: "/shopping/chat", body });
    assert.equal(res.status, 400);
    assert.equal(model.received.length, 0);
  }
});

test("502 on model failure / empty answer; 400 malformed JSON; 404 unknown route", async () => {
  assert.equal((await chat(setup([new Error("down")]).app, "hi")).status, 502);
  assert.equal((await chat(setup([answer("")]).app, "hi")).status, 502);
  const { app } = setup([answer("unused")]);
  assert.equal((await request(app, { path: "/shopping/chat", rawBody: "nope" })).status, 400);
  assert.equal((await request(app, { path: "/shop/chat", body: { prompt: "x" } })).status, 404);
});
