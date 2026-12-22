import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { createShoppingAgent } from "../src/agent/shoppingAgent.js";
import { createSearchTool } from "../src/tools/searchTool.js";
import { checkOnlinePriceAttribution, collectSearchSources, collectStoreAmounts, extractPriceFigures, numbersIn } from "../src/agent/priceAttribution.js";
import { createToolLogger, describeSearchResult } from "../src/agent/toolLogger.js";
import { buildAttributionReminder, SHOPPING_SYSTEM_PROMPT } from "../src/prompts/shoppingPrompt.js";
import { UNVERIFIED_PRICE_NOTE } from "../src/services/shoppingService.js";
import { request, createMemoryLogger } from "./helpers/http.js";
import { ScriptedChatModel, callTools, answer } from "./helpers/scriptedModel.js";

const AMAZON = "https://www.amazon.in/asus-vivobook-15";
const DIGIT = "https://www.digit.in/news/asus-vivobook-14-launch";
function fakeTavily() {
  const queries = [];
  return {
    queries,
    async rawResults({ query }) {
      queries.push(query);
      return {
        query,
        results: [
          { url: AMAZON, title: "ASUS Vivobook 15 (16GB/512GB)", content: "ASUS Vivobook 15 Intel Core i5 16GB RAM 512GB SSD. Deal price: ₹56,990. M.R.P.: ₹72,990", score: 0.9 },
          { url: DIGIT, title: "Asus launches Vivobook 14", content: "The Vivobook 14 price starts from Rs 69,990 in India.", score: 0.8 },
        ],
      };
    },
  };
}
function setup(script) {
  const model = new ScriptedChatModel(script);
  const tavily = fakeTavily();
  const logger = createMemoryLogger();
  const agent = createShoppingAgent({ model, searchTool: createSearchTool({ apiWrapper: tavily }) });
  return { model, tavily, logger, app: createApp({ agent, logger, timeoutMs: 5000 }) };
}
const chat = (app, prompt) => request(app, { path: "/shopping/chat", body: { prompt } });
const lookupAndSearch = () =>
  callTools(["search_product", { productName: "ASUS Vivobook" }], ["tavily_search", { query: "ASUS Vivobook price India" }]);

test("extractPriceFigures reads INR / Rs / ₹ amounts, Indian grouping, k and lakh", () => {
  const figures = extractPriceFigures("INR 55,000 vs Rs. 69,990, ₹56,990, INR 1,00,000, Rs 62k, INR 1.2 lakh, 16GB, 2026");
  assert.deepEqual(figures.map((f) => f.value), [55000, 69990, 56990, 100000, 62000, 120000]);
  assert.ok(numbersIn("Deal price: ₹56,990.").has(56990));
});

test("store amounts come from internal tool results only", () => {
  const amounts = collectStoreAmounts([
    { name: "search_product", content: '{"product":{"priceINR":55000,"price":"INR 55,000"}}' },
    { name: "tavily_search", content: '{"results":[{"url":"https://x.in","content":"Rs 56,990"}]}' },
  ]);
  assert.ok(amounts.has(55000));
  assert.ok(!amounts.has(56990));
});

test("checkOnlinePriceAttribution: cited and present -> ok; no URL, wrong source or merged range -> problems", () => {
  const sources = collectSearchSources([
    { name: "tavily_search", content: JSON.stringify({ results: [{ url: AMAZON, title: "t", content: "Deal price: ₹56,990" }, { url: DIGIT, title: "t", content: "starts from Rs 69,990" }] }) },
  ]);
  const storeAmounts = new Set([55000]);
  const ok = checkOnlinePriceAttribution(`Our store: INR 55,000\nOnline (${AMAZON}): Vivobook 15 16GB - INR 56,990`, { storeAmounts, sources });
  assert.equal(ok.claims.length, 1);
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.claims[0].sources, [AMAZON]);

  const bad = checkOnlinePriceAttribution(
    [
      "Online: prices range from INR 51,000 to INR 1,00,000.", // no source
      `Online (${DIGIT}): Vivobook 15 - INR 56,990`, // figure is in another result, not the cited one
    ].join("\n"),
    { storeAmounts, sources }
  );
  assert.deepEqual(bad.problems.map((p) => [p.figure, p.reason]), [
    ["INR 51,000", "no retrieved source URL on the same line"],
    ["INR 1,00,000", "no retrieved source URL on the same line"],
    ["INR 56,990", "figure not found in the cited search result"],
  ]);
});

test("attributed online prices pass without a re-prompt and are logged as attributed", async () => {
  const { model, logger, app } = setup([
    lookupAndSearch(),
    answer(`Our store: ASUS Vivobook (16GB) INR 55,000, in stock.\nOnline (${AMAZON}): ASUS Vivobook 15 16GB/512GB - INR 56,990\nThe comparison is approximate because configurations differ.`),
  ]);
  const res = await chat(app, "Compare the ASUS Vivobook with online prices");
  assert.equal(res.status, 200);
  assert.equal(model.received.length, 2);
  const log = logger.lines.join("\n");
  assert.doesNotMatch(log, /re-prompting/);
  assert.match(log, /\[grounding\] online price figures: 1 checked, 1 attributed \(INR 56,990 <- https:\/\/www\.amazon\.in\/asus-vivobook-15\)/);
});

test("an unattributed online price range triggers one re-prompt; the rewritten, cited answer is returned", async () => {
  const { model, logger, app } = setup([
    lookupAndSearch(),
    answer("Our store: INR 55,000.\nOnline: Vivobook prices range from INR 51,000 to INR 1,00,000.\nSources: " + AMAZON),
    answer(`Our store: INR 55,000.\nOnline (${AMAZON}): ASUS Vivobook 15 16GB - INR 56,990\nOnline (${DIGIT}): Vivobook 14 - INR 69,990\nApproximate comparison: configurations differ.`),
  ]);
  const res = await chat(app, "Compare the ASUS Vivobook with online prices");
  assert.equal(res.status, 200);
  assert.doesNotMatch(res.body.response, /51,000|1,00,000/);
  assert.match(res.body.response, /INR 69,990/);
  const followUp = model.received[2].filter((m) => m.type === "human").at(-1).content;
  assert.match(followUp, /Source check failed/);
  assert.match(followUp, /INR 51,000: no retrieved source URL on the same line/);
  const log = logger.lines.join("\n");
  assert.match(log, /2 online price figure\(s\) not attributed .*re-prompting once/);
  assert.match(log, /online price figures: 2 checked, 2 attributed/);
  assert.doesNotMatch(res.body.response, new RegExp(UNVERIFIED_PRICE_NOTE));
});

test("figures still unattributed after the re-prompt are disclosed as unverified", async () => {
  const bad = "Our store: INR 55,000.\nOnline: around INR 60,500 on most sites.";
  const { logger, app } = setup([lookupAndSearch(), answer(bad), answer(bad)]);
  const res = await chat(app, "Compare the ASUS Vivobook with online prices");
  assert.equal(res.status, 200);
  assert.match(res.body.response, /Note: these online price figures could not be matched to a retrieved source and should be treated as unverified: INR 60,500\./);
  assert.match(logger.lines.join("\n"), /still 1 unattributed online price figure/);
});

test("store-only answers (no web search) are not attribution-checked", async () => {
  const { model, app } = setup([callTools(["search_product", { productName: "MacBook Air" }]), answer("Our store: MacBook Air costs INR 90,000.")]);
  const res = await chat(app, "Price of MacBook Air?");
  assert.equal(res.status, 200);
  assert.equal(model.received.length, 2);
});

test("tool logger writes each Tavily result with url, title, price figures and content", () => {
  const lines = describeSearchResult(
    JSON.stringify({ query: "q", results: [{ title: "Vivobook 15", url: AMAZON, content: "Deal price: ₹56,990. M.R.P.: ₹72,990" }] }),
    12
  );
  assert.equal(lines[0], '[tool:end]   tavily_search -> query="q" 1 result(s) (12 ms)');
  assert.equal(lines[1], `[tavily:result] 1/1 url=${AMAZON} title="Vivobook 15" prices=["₹56,990","₹72,990"] content="Deal price: ₹56,990. M.R.P.: ₹72,990"`);
  assert.match(describeSearchResult('{"error":"Error 401: Unauthorized"}', 3)[0], /tavily_search -> \{"error":"Error 401: Unauthorized"\} \(3 ms\)/);

  const logger = createMemoryLogger();
  const handler = createToolLogger(logger);
  handler.handleToolStart({ name: "tavily_search" }, '{"query":"q"}', "run-1", undefined, undefined, undefined, "tavily_search");
  handler.handleToolEnd(JSON.stringify({ query: "q", results: [{ title: "t", url: DIGIT, content: "Rs 69,990" }] }), "run-1");
  assert.match(logger.lines.join("\n"), /\[tavily:result\] 1\/1 url=https:\/\/www\.digit\.in\/news\/asus-vivobook-14-launch title="t" prices=\["Rs 69,990"\]/);
});

test("prompt and reminder require one cited source per online price", () => {
  assert.match(SHOPPING_SYSTEM_PROMPT, /Online \(<full URL of the tavily_search result>\)/);
  assert.match(SHOPPING_SYSTEM_PROMPT, /do not merge several results into one price range/);
  const reminder = buildAttributionReminder([{ figure: "INR 51,000", reason: "no retrieved source URL on the same line", line: "Online: INR 51,000" }]);
  assert.match(reminder, /- INR 51,000: no retrieved source URL on the same line/);
});
