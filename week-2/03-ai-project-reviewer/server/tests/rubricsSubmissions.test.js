import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "./helpers/http.js";
import { stubLlm } from "./helpers/stubLlm.js";
import { useInMemoryMongo } from "./helpers/db.js";
import { buildApp, seedSubmission, MISSING_ID, MOCK_RUBRIC, COMPLETE_SUBMISSION, SUMMARY_ONLY_SUBMISSION } from "./helpers/fixtures.js";
import { Rubric } from "../src/models/Rubric.js";
import { Submission } from "../src/models/Submission.js";
import { Review } from "../src/models/Review.js";

useInMemoryMongo();

// ---------- POST /api/rubrics ----------

test("POST /api/rubrics: 201 creates the mock rubric (4 criteria) in MongoDB", async () => {
  const llm = stubLlm("unused");
  const res = await request(buildApp(llm), { method: "POST", path: "/api/rubrics", body: MOCK_RUBRIC });
  assert.equal(res.status, 201);
  assert.equal(res.body.title, MOCK_RUBRIC.title);
  assert.deepEqual(res.body.criteria.map((c) => c.name), ["Functionality", "Validation", "Error handling", "Code organization"]);
  assert.ok(res.body._id && res.body.createdAt);
  assert.equal(await Rubric.countDocuments(), 1);
  assert.equal(llm.calls.length, 0, "creating a rubric never calls the model");
});

const badRubrics = [
  ["criteria missing", { title: "T", assignmentInstructions: "Do it" }, "criteria"],
  ["criteria empty", { ...MOCK_RUBRIC, criteria: [] }, "criteria"],
  ["criterion name blank", { ...MOCK_RUBRIC, criteria: [{ name: "   ", description: "d" }] }, "criteria.0.name"],
  ["criterion description missing", { ...MOCK_RUBRIC, criteria: [{ name: "Validation" }] }, "criteria.0.description"],
  ["duplicate criterion names", { ...MOCK_RUBRIC, criteria: [{ name: "A", description: "x" }, { name: "a", description: "y" }] }, "criteria"],
  ["too many criteria", { ...MOCK_RUBRIC, criteria: Array.from({ length: 13 }, (_, i) => ({ name: `C${i}`, description: "d" })) }, "criteria"],
  ["title too long", { ...MOCK_RUBRIC, title: "x".repeat(121) }, "title"],
  ["instructions blank", { ...MOCK_RUBRIC, assignmentInstructions: " \n " }, "assignmentInstructions"],
  ["unknown field", { ...MOCK_RUBRIC, grade: "A" }, "body"],
];
for (const [name, body, field] of badRubrics) {
  test(`POST /api/rubrics: 400 when ${name}, nothing saved`, async () => {
    const res = await request(buildApp(stubLlm("unused")), { method: "POST", path: "/api/rubrics", body });
    assert.equal(res.status, 400);
    assert.equal(res.body.error, "Invalid request body");
    assert.ok(res.body.details.some((d) => d.field === field), JSON.stringify(res.body.details));
    assert.equal(await Rubric.countDocuments(), 0);
  });
}

test("GET /api/rubrics: 200 lists saved rubrics", async () => {
  await Rubric.create(MOCK_RUBRIC);
  const res = await request(buildApp(stubLlm("unused")), { path: "/api/rubrics" });
  assert.equal(res.status, 200);
  assert.equal(res.body.length, 1);
  assert.equal(res.body[0].criteria.length, 4);
});

// ---------- POST /api/submissions ----------

test("POST /api/submissions: 201 creates a pending submission linked to the rubric", async () => {
  const rubric = await Rubric.create(MOCK_RUBRIC);
  const res = await request(buildApp(stubLlm("unused")), {
    method: "POST",
    path: "/api/submissions",
    body: { ...COMPLETE_SUBMISSION, rubricId: String(rubric._id) },
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.status, "pending");
  assert.equal(res.body.rubricId, String(rubric._id));
  assert.equal(res.body.rubric.title, MOCK_RUBRIC.title);
  const saved = await Submission.findById(res.body._id).lean();
  assert.equal(saved.codeExcerpt, COMPLETE_SUBMISSION.codeExcerpt);
});

test("POST /api/submissions: codeExcerpt is optional (omitted -> stored as empty string)", async () => {
  const rubric = await Rubric.create(MOCK_RUBRIC);
  const { codeExcerpt, ...noCode } = SUMMARY_ONLY_SUBMISSION;
  const res = await request(buildApp(stubLlm("unused")), {
    method: "POST",
    path: "/api/submissions",
    body: { ...noCode, rubricId: String(rubric._id) },
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.codeExcerpt, "");
});

test("POST /api/submissions: 404 when the rubric does not exist, nothing saved", async () => {
  const res = await request(buildApp(stubLlm("unused")), {
    method: "POST",
    path: "/api/submissions",
    body: { ...COMPLETE_SUBMISSION, rubricId: MISSING_ID },
  });
  assert.equal(res.status, 404);
  assert.match(res.body.error, /Rubric .* not found/);
  assert.equal(await Submission.countDocuments(), 0);
});

const badSubmissions = [
  ["rubricId is not an ObjectId", { rubricId: "abc" }, "rubricId"],
  ["rubricId missing", { rubricId: undefined }, "rubricId"],
  ["projectName blank", { projectName: "  " }, "projectName"],
  ["summary missing", { summary: undefined }, "summary"],
  ["summary too long", { summary: "x".repeat(4001) }, "summary"],
  ["codeExcerpt too long", { codeExcerpt: "x".repeat(8001) }, "codeExcerpt"],
  ["client tries to set status", { status: "reviewed" }, "body"],
];
for (const [name, override, field] of badSubmissions) {
  test(`POST /api/submissions: 400 when ${name}, nothing saved`, async () => {
    const rubric = await Rubric.create(MOCK_RUBRIC);
    const body = { ...COMPLETE_SUBMISSION, rubricId: String(rubric._id), ...override };
    const res = await request(buildApp(stubLlm("unused")), { method: "POST", path: "/api/submissions", body });
    assert.equal(res.status, 400);
    assert.ok(res.body.details.some((d) => d.field === field), JSON.stringify(res.body.details));
    assert.equal(await Submission.countDocuments(), 0);
  });
}

// ---------- GET /api/submissions ----------

test("GET /api/submissions: 200 with rubric title, review counts and latest review status", async () => {
  const { submission } = await seedSubmission();
  await Review.create({ submissionId: submission._id, draftFeedback: "draft one" });
  await Review.create({ submissionId: submission._id, draftFeedback: "draft two", status: "approved", finalFeedback: "final" });
  const res = await request(buildApp(stubLlm("unused")), { path: "/api/submissions" });
  assert.equal(res.status, 200);
  assert.equal(res.body.length, 1);
  const [s] = res.body;
  assert.equal(s.rubric.title, MOCK_RUBRIC.title);
  assert.deepEqual(s.reviewCounts, { draft: 1, approved: 1 });
  assert.equal(s.latestReviewStatus, "approved");
});

test("GET /api/submissions: submission without reviews reports zero counts", async () => {
  await seedSubmission();
  const res = await request(buildApp(stubLlm("unused")), { path: "/api/submissions" });
  assert.deepEqual(res.body[0].reviewCounts, { draft: 0, approved: 0 });
  assert.equal(res.body[0].latestReviewStatus, null);
  assert.equal(res.body[0].status, "pending");
});

// ---------- generic HTTP behaviour ----------

test("malformed JSON -> 400; unknown route -> 404 JSON", async () => {
  const app = buildApp(stubLlm("unused"));
  const bad = await request(app, { method: "POST", path: "/api/rubrics", rawBody: '{"title":' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, "Malformed JSON in request body");
  const missing = await request(app, { path: "/api/nope" });
  assert.equal(missing.status, 404);
  assert.match(missing.body.error, /Route GET \/api\/nope not found/);
});

test("oversized body -> 413", async () => {
  const res = await request(buildApp(stubLlm("unused")), {
    method: "POST",
    path: "/api/rubrics",
    rawBody: JSON.stringify({ title: "x".repeat(70 * 1024) }),
  });
  assert.equal(res.status, 413);
});
