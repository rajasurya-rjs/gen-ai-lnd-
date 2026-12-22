// Starter CRUD kept working after the refactor, plus the stateless class-3 assistant chat.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { SystemMessage, HumanMessage } from "@langchain/core/messages";
import { createApp } from "../src/app.js";
import { startServer, createMemoryLogger } from "./helpers/http.js";
import { stubLlm } from "./helpers/stubLlm.js";
import { startTestDb, StudyPlan } from "./helpers/db.js";

let db;
let api;
let llm;

before(async () => {
  db = await startTestDb();
});
after(async () => {
  await api?.close();
  await db.stop();
});
beforeEach(async () => {
  await db.clear();
});

async function setup(...replies) {
  await api?.close();
  llm = stubLlm(...replies);
  api = await startServer(createApp({ llm, logger: createMemoryLogger() }));
}

test("goals and manual plans CRUD (course starter behaviour)", async () => {
  await setup("unused");
  const created = await api.post("/api/goals", {
    subject: "Node.js", topics: ["Express", "Mongoose"], deadline: "2027-01-10", hoursPerDay: 2, proficiency: "Intermediate",
  });
  assert.equal(created.status, 201);
  const id = created.body._id;

  const updated = await api.patch(`/api/goals/${id}`, { status: "completed" });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.status, "completed");

  const plan = await api.post("/api/plans", { goalId: id, title: "Manual plan", tasks: [{ title: "Read docs" }] });
  assert.equal(plan.status, 201);
  assert.equal(plan.body.source, "manual");

  const blockedDelete = await api.request({ method: "DELETE", path: `/api/goals/${id}` });
  assert.equal(blockedDelete.status, 409);

  assert.equal((await api.request({ method: "DELETE", path: `/api/plans/${plan.body._id}` })).status, 204);
  assert.equal((await api.request({ method: "DELETE", path: `/api/goals/${id}` })).status, 204);
  assert.equal(await StudyPlan.countDocuments(), 0);
  assert.equal(llm.calls.length, 0);
});

test("CRUD validation: invalid ids -> 400, unknown ids -> 404, schema errors -> 400, unknown route -> 404", async () => {
  await setup("unused");
  assert.equal((await api.patch("/api/goals/not-an-id", { subject: "x" })).status, 400);
  assert.equal((await api.get("/api/plans/123")).status, 400);
  assert.equal((await api.patch("/api/goals/64b7f0c2a1b2c3d4e5f60718", { subject: "x" })).status, 404);
  assert.equal((await api.get("/api/plans/64b7f0c2a1b2c3d4e5f60718")).status, 404);
  const badGoal = await api.post("/api/goals", { subject: "x", topics: [], deadline: "2027-01-01", hoursPerDay: 0.1 });
  assert.equal(badGoal.status, 400);
  assert.equal((await api.get("/api/nope")).status, 404);
});

test("assistant chat: { prompt } -> { response } with system + human messages, using the same injected model", async () => {
  await setup("A closure keeps access to outer variables.");
  const res = await api.post("/api/ai/chat", { prompt: "What is a closure?" });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { response: "A closure keeps access to outer variables." });
  assert.equal(llm.calls.length, 1);
  assert.ok(llm.calls[0][0] instanceof SystemMessage);
  assert.ok(llm.calls[0][1] instanceof HumanMessage);
  assert.equal(llm.calls[0][1].content, "What is a closure?");
});

test("assistant chat: blank prompt -> 400 without a model call; model failure or empty answer -> 502", async () => {
  await setup("unused");
  assert.equal((await api.post("/api/ai/chat", { prompt: "   " })).status, 400);
  assert.equal((await api.post("/api/ai/chat", {})).status, 400);
  assert.equal(llm.calls.length, 0);

  await setup(new Error("boom"));
  assert.equal((await api.post("/api/ai/chat", { prompt: "hi" })).status, 502);
  await setup("");
  assert.equal((await api.post("/api/ai/chat", { prompt: "hi" })).status, 502);
});

test("class-4 conversation endpoints are not part of this build", async () => {
  await setup("unused");
  assert.equal((await api.get("/api/ai/conversations")).status, 404);
});

test("CORS allows the configured React dev origin", async () => {
  await setup("unused");
  const res = await api.request({ path: "/health", headers: { origin: "http://localhost:5201" } });
  assert.equal(res.headers.get("access-control-allow-origin"), "http://localhost:5201");
});
