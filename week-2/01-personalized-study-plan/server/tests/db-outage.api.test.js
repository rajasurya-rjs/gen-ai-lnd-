// A real database outage (the in-memory mongod is stopped) -> HTTP 500, no model call, no crash.
import { test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { createApp } from "../src/app.js";
import { startServer, createMemoryLogger } from "./helpers/http.js";
import { stubLlm, fittingPlan } from "./helpers/stubLlm.js";
import { startTestDb, reactGoal } from "./helpers/db.js";

test("MongoDB unavailable -> preview and confirm answer 500 'Database error' and Gemini is never called", async () => {
  const NOW = new Date("2026-12-22T10:00:00Z");
  const db = await startTestDb();
  mongoose.set("bufferTimeoutMS", 1500); // fail fast instead of buffering for 10 s
  const llm = stubLlm(fittingPlan);
  const logger = createMemoryLogger();
  const api = await startServer(createApp({ llm, logger, now: () => NOW }));
  try {
    const goal = await reactGoal(NOW);
    await db.mongod.stop(); // the database goes away under the running app

    const preview = await api.post("/api/plans/preview", { goalId: String(goal._id) });
    assert.equal(preview.status, 500);
    assert.match(preview.body.error, /Database error/);

    const confirm = await api.post("/api/plans/confirm", {
      goalId: String(goal._id),
      goalVersion: goal.updatedAt.toISOString(),
      generatedPlan: "Day 1 (2026-12-22) - 1.5 h",
    });
    assert.equal(confirm.status, 500);
    assert.equal(llm.calls.length, 0);
    assert.ok(logger.lines.some((l) => l.includes("[db]") && l.includes("-> 500")));
  } finally {
    await api.close();
    await mongoose.disconnect().catch(() => {});
  }
});
