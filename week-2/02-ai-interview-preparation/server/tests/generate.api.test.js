import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { PracticeSet } from "../src/models/PracticeSet.js";
import { InterviewProfile } from "../src/models/InterviewProfile.js";
import { INTERVIEWER_SYSTEM_PROMPT, DIFFICULTY_GUIDANCE } from "../src/prompts/interviewerPrompt.js";
import { request, createMemoryLogger } from "./helpers/http.js";
import { stubLlm, callText, questionSet, FAKE_KEY } from "./helpers/stubLlm.js";
import { startTestDatabase, counts, createProfile } from "./helpers/db.js";

let db;
before(async () => {
  db = await startTestDatabase();
});
after(async () => db.stop());
beforeEach(async () => db.clear());

function build(...replies) {
  const llm = stubLlm(...replies);
  const logger = createMemoryLogger();
  return { app: createApp({ llm, logger, timeoutMs: 5000 }), llm, logger };
}

const generate = (app, body) => request(app, { method: "POST", path: "/api/practice/generate", body });
const llmInvokeLines = (logger) => logger.lines.filter((l) => l.includes("[llm] invoke"));

describe("POST /api/practice/generate - success", () => {
  test("Frontend profile, 5 questions: 201 returns the saved PracticeSet and it is in MongoDB", async () => {
    const profile = await createProfile();
    const { app, llm, logger } = build(questionSet(5));
    const res = await generate(app, { profileId: String(profile._id), questionCount: 5 });

    assert.equal(res.status, 201);
    assert.equal(res.body.profileId, String(profile._id));
    assert.equal(res.body.questionCount, 5);
    assert.equal(res.body.questions.length, 5);
    assert.match(res.body.questionsText, /^1\. .+\n2\. .+\n3\. .+\n4\. .+\n5\. .+$/);
    assert.ok(res.body.createdAt);

    const saved = await PracticeSet.findById(res.body._id).lean();
    assert.equal(saved.questionsText, res.body.questionsText);
    assert.equal(llm.calls.length, 1);
    assert.equal(llmInvokeLines(logger).length, 1);
    assert.ok(logger.lines.some((l) => l.includes("[db] saved PracticeSet")));
  });

  test("the model receives the SAVED profile fields from MongoDB, not values from the request body", async () => {
    const profile = await createProfile({ role: "Accessibility Engineer", experienceLevel: "Advanced", topics: ["ARIA", "Screen readers", "Focus management"] });
    const { app, llm } = build(questionSet(3));
    const res = await generate(app, { profileId: String(profile._id), questionCount: 3, role: "Hacker", experienceLevel: "Beginner", topics: ["Cooking"] });

    assert.equal(res.status, 201);
    const { system, human } = callText(llm.calls[0]);
    assert.equal(system, INTERVIEWER_SYSTEM_PROMPT);
    assert.match(human, /<candidate_profile>\nRole: Accessibility Engineer\nExperience level: Advanced\nTopics: ARIA, Screen readers, Focus management\n<\/candidate_profile>/);
    assert.ok(human.includes(DIFFICULTY_GUIDANCE.Advanced));
    assert.match(human, /Write exactly 3 interview questions/);
    assert.ok(!human.includes("Hacker") && !human.includes("Cooking"), "request-body profile fields are ignored");
    assert.ok(!system.includes("Accessibility Engineer"), "profile data is never in the system prompt");
  });

  test("Beginner and Advanced profiles get different difficulty guidance in the prompt", async () => {
    const beginner = await createProfile({ experienceLevel: "Beginner" });
    const advanced = await createProfile({ experienceLevel: "Advanced" });
    const { app, llm } = build(questionSet(2));
    await generate(app, { profileId: String(beginner._id), questionCount: 2 });
    await generate(app, { profileId: String(advanced._id), questionCount: 2 });
    const [b, a] = llm.calls.map((c) => callText(c).human);
    assert.ok(b.includes(DIFFICULTY_GUIDANCE.Beginner) && !b.includes(DIFFICULTY_GUIDANCE.Advanced));
    assert.ok(a.includes(DIFFICULTY_GUIDANCE.Advanced) && !a.includes(DIFFICULTY_GUIDANCE.Beginner));
  });

  test("count boundaries 1 and 10 are accepted", async () => {
    const profile = await createProfile();
    for (const n of [1, 10]) {
      const { app } = build(questionSet(n));
      const res = await generate(app, { profileId: String(profile._id), questionCount: n });
      assert.equal(res.status, 201, `count ${n}`);
      assert.equal(res.body.questions.length, n);
    }
    assert.equal((await counts()).practiceSets, 2);
  });

  test("markdown and a preamble are normalised to plain numbered lines before saving", async () => {
    const profile = await createProfile();
    const messy = "Here are your questions:\n\n**1.** What is a closure in JavaScript?\n- 2) How does React decide when to re-render a component?";
    const { app } = build(messy);
    const res = await generate(app, { profileId: String(profile._id), questionCount: 2 });
    assert.equal(res.status, 201);
    assert.equal(res.body.questionsText, "1. What is a closure in JavaScript?\n2. How does React decide when to re-render a component?");
  });

  test("the response contains only the saved document, never provider metadata", async () => {
    const profile = await createProfile();
    const { app } = build(questionSet(2));
    const res = await generate(app, { profileId: String(profile._id), questionCount: 2 });
    assert.equal(res.status, 201);
    assert.deepEqual(Object.keys(res.body).sort(), ["_id", "createdAt", "profileId", "questionCount", "questions", "questionsText"]);
    for (const leak of ["usage_metadata", "response_metadata", "safetyRatings", "finishReason", "total_tokens"]) {
      assert.ok(!res.text.includes(leak), `response must not contain ${leak}`);
    }
  });

  test("wrong question count triggers exactly one retry; the corrected set is saved", async () => {
    const profile = await createProfile();
    const { app, llm, logger } = build(questionSet(4), questionSet(5));
    const res = await generate(app, { profileId: String(profile._id), questionCount: 5 });
    assert.equal(res.status, 201);
    assert.equal(res.body.questions.length, 5);
    assert.equal(llm.calls.length, 2);
    const retryHuman = callText(llm.calls[1]).human;
    assert.match(retryHuman, /expected 5 numbered questions, got 4/);
    assert.ok(logger.lines.some((l) => l.includes("retrying once")));
  });
});

describe("POST /api/practice/generate - failures", () => {
  test("still the wrong count after the retry -> 502 and no PracticeSet", async () => {
    const profile = await createProfile();
    const { app, llm } = build(questionSet(3));
    const res = await generate(app, { profileId: String(profile._id), questionCount: 5 });
    assert.equal(res.status, 502);
    assert.match(res.body.error, /Nothing was saved/);
    assert.equal(llm.calls.length, 2);
    assert.equal((await counts()).practiceSets, 0);
  });

  test("provider error -> 502, no PracticeSet, provider message not leaked", async () => {
    const profile = await createProfile();
    const { app, logger } = build(new Error(`[GoogleGenerativeAI Error]: 503 Service Unavailable key=${FAKE_KEY}`));
    const res = await generate(app, { profileId: String(profile._id), questionCount: 5 });
    assert.equal(res.status, 502);
    assert.ok(!res.text.includes("503") && !res.text.includes(FAKE_KEY.slice(0, 8)));
    assert.equal((await counts()).practiceSets, 0);
    assert.ok(logger.lines.some((l) => l.includes("[llm] failed purpose=generate-questions")));
    assert.ok(!logger.lines.join("\n").includes(FAKE_KEY), "key-shaped strings are redacted from logs");
  });

  test("empty model output -> 502 and no PracticeSet", async () => {
    const profile = await createProfile();
    const { app } = build("   ");
    const res = await generate(app, { profileId: String(profile._id), questionCount: 3 });
    assert.equal(res.status, 502);
    assert.equal((await counts()).practiceSets, 0);
  });

  test("missing profile -> 404 with no model call", async () => {
    const { app, llm, logger } = build(questionSet(5));
    const res = await generate(app, { profileId: "6b2a11493b4e2aea4a8312ff", questionCount: 5 });
    assert.equal(res.status, 404);
    assert.equal(res.body.error, "Interview profile 6b2a11493b4e2aea4a8312ff not found");
    assert.equal(llm.calls.length, 0);
    assert.equal(llmInvokeLines(logger).length, 0);
    assert.equal((await counts()).practiceSets, 0);
  });

  const badBodies = [
    ["count 0", { questionCount: 0 }, "questionCount"],
    ["count 11", { questionCount: 11 }, "questionCount"],
    ["count -3", { questionCount: -3 }, "questionCount"],
    ["decimal count", { questionCount: 2.5 }, "questionCount"],
    ["count as a string", { questionCount: "5" }, "questionCount"],
    ["missing count", { questionCount: undefined }, "questionCount"],
    ["invalid ObjectId", { profileId: "abc123", questionCount: 5 }, "profileId"],
    ["12-character id", { profileId: "abcdefghijkl", questionCount: 5 }, "profileId"],
    ["missing profileId", { profileId: undefined, questionCount: 5 }, "profileId"],
  ];
  for (const [name, patch, field] of badBodies) {
    test(`400 for ${name} with no model call and no PracticeSet`, async () => {
      const profile = await createProfile();
      const { app, llm } = build(questionSet(5));
      const res = await generate(app, { profileId: String(profile._id), ...patch });
      assert.equal(res.status, 400);
      assert.ok(res.body.details.some((d) => d.field === field), JSON.stringify(res.body));
      assert.equal(llm.calls.length, 0);
      assert.equal((await counts()).practiceSets, 0);
    });
  }

  test("400 when the body is missing entirely", async () => {
    const { app, llm } = build(questionSet(5));
    const res = await request(app, { method: "POST", path: "/api/practice/generate" });
    assert.equal(res.status, 400);
    assert.equal(llm.calls.length, 0);
  });

  test("database failure while loading the profile -> 500 with no model call", async (t) => {
    const profile = await createProfile();
    t.mock.method(InterviewProfile, "findById", () => {
      throw new Error("MongoServerSelectionError: connection refused");
    });
    const { app, llm } = build(questionSet(5));
    const res = await generate(app, { profileId: String(profile._id), questionCount: 5 });
    assert.equal(res.status, 500);
    assert.equal(res.body.error, "Database error. Please try again later.");
    assert.equal(llm.calls.length, 0);
  });

  test("database failure while saving -> 500 and no PracticeSet", async (t) => {
    const profile = await createProfile();
    t.mock.method(PracticeSet, "create", async () => {
      throw new Error("WriteConcernError");
    });
    const { app, llm, logger } = build(questionSet(5));
    const res = await generate(app, { profileId: String(profile._id), questionCount: 5 });
    assert.equal(res.status, 500);
    assert.equal(llm.calls.length, 1, "the model was called; only the write failed");
    t.mock.restoreAll();
    assert.equal((await counts()).practiceSets, 0);
    assert.ok(logger.lines.some((l) => l.includes("create PracticeSet failed")));
  });

  test("database disconnected -> 500 (real connection closed, not a mock)", async () => {
    const profile = await createProfile();
    await db.disconnect();
    try {
      const { app, llm } = build(questionSet(5));
      const res = await generate(app, { profileId: String(profile._id), questionCount: 5 });
      assert.equal(res.status, 500);
      assert.equal(res.body.error, "Database error. Please try again later.");
      assert.equal(llm.calls.length, 0);
    } finally {
      await db.reconnect();
    }
  });
});
