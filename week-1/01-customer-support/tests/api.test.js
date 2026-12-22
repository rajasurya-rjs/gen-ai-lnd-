import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { request, createMemoryLogger } from "./helpers/http.js";

/** Stub generator: records calls and returns/throws whatever the test wants. */
function stubGenerator(behaviour) {
  const calls = [];
  return {
    calls,
    async generateText(args) {
      calls.push(args);
      return typeof behaviour === "function" ? behaviour(args) : behaviour;
    },
  };
}

const valid = { customerName: "Rahul", complaint: "I received a damaged product yesterday.", tone: "professional" };

test("200: returns only the generated text in `response`", async () => {
  const gen = stubGenerator("  Dear Rahul, damaged products are eligible for replacement after verification.  ");
  const res = await request(createApp({ textGenerator: gen, logger: createMemoryLogger() }), { path: "/support/reply", body: valid });
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.body), ["response"]);
  assert.equal(res.body.response, "Dear Rahul, damaged products are eligible for replacement after verification.");
  assert.equal(gen.calls.length, 1);
  assert.match(gen.calls[0].systemInstruction, /Returns are accepted within seven days of delivery/);
  assert.match(gen.calls[0].prompt, /<customer_complaint>\nI received a damaged product yesterday.\n<\/customer_complaint>/);
});

test("200: tone is case-insensitive and trimmed", async () => {
  const gen = stubGenerator("Hi Rahul!");
  const res = await request(createApp({ textGenerator: gen, logger: createMemoryLogger() }), {
    path: "/support/reply",
    body: { ...valid, tone: "  Friendly " },
  });
  assert.equal(res.status, 200);
  assert.match(gen.calls[0].prompt, /Requested tone: friendly/);
});

const invalidCases = [
  ["empty complaint", { ...valid, complaint: "" }, "complaint"],
  ["whitespace complaint", { ...valid, complaint: "   " }, "complaint"],
  ["missing customerName", { complaint: valid.complaint, tone: "friendly" }, "customerName"],
  ["numeric customerName", { ...valid, customerName: 42 }, "customerName"],
  ["unsupported tone", { ...valid, tone: "sarcastic" }, "tone"],
  ["missing tone", { customerName: "Rahul", complaint: "Late order" }, "tone"],
  ["complaint too long", { ...valid, complaint: "x".repeat(2001) }, "complaint"],
];

for (const [name, body, field] of invalidCases) {
  test(`400: ${name} never reaches the model`, async () => {
    const gen = stubGenerator("should not be called");
    const res = await request(createApp({ textGenerator: gen, logger: createMemoryLogger() }), { path: "/support/reply", body });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, "Invalid request body");
    assert.ok(res.body.details.some((d) => d.field === field), JSON.stringify(res.body.details));
    assert.equal(gen.calls.length, 0);
  });
}

test("400: body that is not a JSON object", async () => {
  const gen = stubGenerator("x");
  const res = await request(createApp({ textGenerator: gen, logger: createMemoryLogger() }), { path: "/support/reply", rawBody: "[1,2]" });
  assert.equal(res.status, 400);
  assert.equal(res.body.details[0].message, "Request body must be a JSON object");
});

test("400: malformed JSON", async () => {
  const res = await request(createApp({ textGenerator: stubGenerator("x"), logger: createMemoryLogger() }), {
    path: "/support/reply",
    rawBody: '{"customerName": "Rahul",',
  });
  assert.equal(res.status, 400);
  assert.equal(res.body.error, "Malformed JSON in request body");
});

test("502: upstream failure is reported generically and logged without secrets", async () => {
  // Build the fake key at runtime so no key-shaped literal is committed (secret scanners).
  const keyPrefix = ["AI", "za"].join("");
  const fakeKey = keyPrefix + "X".repeat(35);
  const logger = createMemoryLogger();
  const gen = stubGenerator(() => {
    throw new Error(`403 PERMISSION_DENIED key=${fakeKey}`);
  });
  const res = await request(createApp({ textGenerator: gen, logger }), { path: "/support/reply", body: valid });
  assert.equal(res.status, 502);
  assert.deepEqual(Object.keys(res.body), ["error"]);
  assert.doesNotMatch(res.body.error, /PERMISSION/);
  assert.ok(!res.body.error.includes(keyPrefix));
  const log = logger.lines.join("\n");
  assert.match(log, /\[upstream\]/);
  assert.ok(!log.includes(fakeKey));
  assert.ok(!log.includes(keyPrefix + "XXXX"));
});

test("502: empty model answer", async () => {
  for (const empty of ["", "   \n", undefined]) {
    const res = await request(createApp({ textGenerator: stubGenerator(empty), logger: createMemoryLogger() }), {
      path: "/support/reply",
      body: valid,
    });
    assert.equal(res.status, 502);
  }
});

test("404: unknown route and wrong method", async () => {
  const app = createApp({ textGenerator: stubGenerator("x"), logger: createMemoryLogger() });
  assert.equal((await request(app, { path: "/support/unknown", body: valid })).status, 404);
  assert.equal((await request(app, { method: "GET", path: "/support/reply" })).status, 404);
});

test("GET /health does not call the model", async () => {
  const gen = stubGenerator("x");
  const res = await request(createApp({ textGenerator: gen, logger: createMemoryLogger() }), { method: "GET", path: "/health" });
  assert.equal(res.status, 200);
  assert.equal(gen.calls.length, 0);
});
