import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/app.js";
import { InterviewProfile } from "../src/models/InterviewProfile.js";
import { AnswerReview } from "../src/models/AnswerReview.js";
import { PracticeSet } from "../src/models/PracticeSet.js";
import { request, createMemoryLogger } from "./helpers/http.js";
import { stubLlm } from "./helpers/stubLlm.js";
import { startTestDatabase, counts, createProfile } from "./helpers/db.js";

let db;
before(async () => {
  db = await startTestDatabase();
});
after(async () => db.stop());
beforeEach(async () => db.clear());

const build = () => {
  const llm = stubLlm("unused");
  const logger = createMemoryLogger();
  return { app: createApp({ llm, logger }), llm, logger };
};

const VALID = { role: "Frontend Developer", experienceLevel: "Intermediate", topics: ["JavaScript", "React", "Browser APIs"] };

describe("POST /api/profiles", () => {
  test("201 creates and returns the saved profile (trimmed, de-duplicated topics) and logs the write", async () => {
    const { app, llm, logger } = build();
    const res = await request(app, {
      method: "POST",
      path: "/api/profiles",
      body: { role: "  Frontend Developer ", experienceLevel: "Intermediate", topics: [" JavaScript", "React", "react", "Browser APIs "] },
    });
    assert.equal(res.status, 201);
    assert.match(res.body._id, /^[0-9a-f]{24}$/);
    assert.equal(res.body.role, "Frontend Developer");
    assert.deepEqual(res.body.topics, ["JavaScript", "React", "Browser APIs"]);
    assert.ok(res.body.createdAt && res.body.updatedAt, "timestamps present");
    const saved = await InterviewProfile.findById(res.body._id).lean();
    assert.equal(saved.experienceLevel, "Intermediate");
    assert.equal(llm.calls.length, 0, "profile CRUD never calls the model");
    assert.ok(logger.lines.some((l) => l.includes("[db] saved InterviewProfile")));
  });

  const invalid = [
    ["missing role", { experienceLevel: "Beginner", topics: ["JS"] }, "role"],
    ["blank role", { ...VALID, role: "   " }, "role"],
    ["role too long", { ...VALID, role: "x".repeat(81) }, "role"],
    ["unknown experience level", { ...VALID, experienceLevel: "Expert" }, "experienceLevel"],
    ["lower-case level", { ...VALID, experienceLevel: "beginner" }, "experienceLevel"],
    ["empty topics", { ...VALID, topics: [] }, "topics"],
    ["topics not an array", { ...VALID, topics: "JavaScript, React" }, "topics"],
    ["blank topic", { ...VALID, topics: ["JavaScript", "  "] }, "topics.1"],
    ["non-string topic", { ...VALID, topics: ["JavaScript", 42] }, "topics.1"],
    ["too many topics", { ...VALID, topics: Array.from({ length: 11 }, (_, i) => `Topic ${i}`) }, "topics"],
    ["body is an array", [VALID], "body"],
  ];
  for (const [name, body, field] of invalid) {
    test(`400 for ${name}; nothing saved`, async () => {
      const { app } = build();
      const res = await request(app, { method: "POST", path: "/api/profiles", body });
      assert.equal(res.status, 400);
      assert.equal(res.body.error, "Invalid request body");
      assert.ok(res.body.details.some((d) => d.field === field), JSON.stringify(res.body.details));
      assert.equal((await counts()).profiles, 0);
    });
  }

  test("400 for malformed JSON", async () => {
    const { app } = build();
    const res = await request(app, { method: "POST", path: "/api/profiles", rawBody: '{"role": "x",' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, "Malformed JSON in request body");
  });

  test("500 with a generic message when the database write fails", async (t) => {
    t.mock.method(InterviewProfile, "create", async () => {
      throw new Error("connection reset by peer");
    });
    const { app, logger } = build();
    const res = await request(app, { method: "POST", path: "/api/profiles", body: VALID });
    assert.equal(res.status, 500);
    assert.deepEqual(res.body, { error: "Database error. Please try again later." });
    assert.ok(logger.lines.some((l) => l.includes("create InterviewProfile failed")));
  });
});

describe("Mongoose schema (defence in depth behind the zod validation)", () => {
  test("rejects empty topics, blank topics and an unknown level", async () => {
    await assert.rejects(InterviewProfile.create({ role: "Dev", experienceLevel: "Beginner", topics: [] }), /topics must be a non-empty array/);
    await assert.rejects(InterviewProfile.create({ role: "Dev", experienceLevel: "Beginner", topics: ["JS", " "] }), /non-blank/);
    await assert.rejects(InterviewProfile.create({ role: "Dev", experienceLevel: "Guru", topics: ["JS"] }), /experienceLevel must be/);
    await assert.rejects(InterviewProfile.create({ experienceLevel: "Beginner", topics: ["JS"] }), /role is required/);
  });

  test("PracticeSet and AnswerReview require a profileId reference", async () => {
    await assert.rejects(PracticeSet.create({ questionsText: "1. Q?", questionCount: 1 }), /profileId/);
    await assert.rejects(AnswerReview.create({ question: "Q", answer: "A", feedback: "F" }), /profileId/);
  });
});

describe("GET /api/profiles", () => {
  test("200 lists saved profiles, newest first", async () => {
    await createProfile({ role: "Older" });
    await new Promise((r) => setTimeout(r, 5));
    await createProfile({ role: "Newer", experienceLevel: "Advanced" });
    const { app } = build();
    const res = await request(app, { path: "/api/profiles" });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.map((p) => p.role), ["Newer", "Older"]);
    assert.equal(res.body[0].__v, undefined);
  });

  test("200 with an empty array when there are no profiles", async () => {
    const res = await request(build().app, { path: "/api/profiles" });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, []);
  });

  test("500 when the database query fails", async (t) => {
    t.mock.method(InterviewProfile, "find", () => {
      throw new Error("MongoNetworkError: connection closed");
    });
    const res = await request(build().app, { path: "/api/profiles" });
    assert.equal(res.status, 500);
    assert.equal(res.body.error, "Database error. Please try again later.");
  });
});

describe("GET /api/profiles/:id/reviews and /practice-sets", () => {
  test("200 lists only this profile's reviews, newest first", async () => {
    const mine = await createProfile();
    const other = await createProfile({ role: "Backend Developer" });
    const base = { question: "Explain closures", answer: "A", feedback: "Score: 5/10", rubric: "conceptual" };
    await AnswerReview.create({ ...base, profileId: mine._id, question: "first" });
    await new Promise((r) => setTimeout(r, 5));
    await AnswerReview.create({ ...base, profileId: mine._id, question: "second" });
    await AnswerReview.create({ ...base, profileId: other._id, question: "not mine" });

    const res = await request(build().app, { path: `/api/profiles/${mine._id}/reviews` });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.map((r) => r.question), ["second", "first"]);
    assert.ok(res.body.every((r) => r.profileId === String(mine._id)));
  });

  test("200 lists this profile's practice sets newest first, with the parsed questions virtual", async () => {
    const mine = await createProfile();
    await PracticeSet.create({ profileId: mine._id, questionsText: "1. What is a closure?\n2. What is the event loop?", questionCount: 2 });
    const res = await request(build().app, { path: `/api/profiles/${mine._id}/practice-sets` });
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 1);
    assert.deepEqual(res.body[0].questions, ["What is a closure?", "What is the event loop?"]);
  });

  test("200 with an empty list for a profile without reviews", async () => {
    const mine = await createProfile();
    const res = await request(build().app, { path: `/api/profiles/${mine._id}/reviews` });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, []);
  });

  for (const sub of ["reviews", "practice-sets"]) {
    test(`404 for /${sub} of a missing profile`, async () => {
      const res = await request(build().app, { path: `/api/profiles/6b2a11493b4e2aea4a8312ff/${sub}` });
      assert.equal(res.status, 404);
      assert.match(res.body.error, /not found/);
    });

    test(`400 for /${sub} with an invalid ObjectId`, async () => {
      const res = await request(build().app, { path: `/api/profiles/not-an-id/${sub}` });
      assert.equal(res.status, 400);
      assert.equal(res.body.details[0].field, "id");
    });
  }

  test("500 when listing reviews fails in the database", async (t) => {
    const mine = await createProfile();
    t.mock.method(AnswerReview, "find", () => {
      throw new Error("query failed");
    });
    const res = await request(build().app, { path: `/api/profiles/${mine._id}/reviews` });
    assert.equal(res.status, 500);
  });
});

test("unknown routes return JSON 404", async () => {
  const res = await request(build().app, { path: "/api/nope" });
  assert.equal(res.status, 404);
  assert.equal(res.body.error, "Route GET /api/nope not found");
});
