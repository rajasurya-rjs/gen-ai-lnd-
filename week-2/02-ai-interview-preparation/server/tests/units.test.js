import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { AIMessage } from "@langchain/core/messages";
import { checkQuestionSet, parseNumberedQuestions, formatQuestionSet } from "../src/core/questionText.js";
import { checkEvaluation } from "../src/core/evaluationText.js";
import { dataBlock } from "../src/prompts/dataBlocks.js";
import { INTERVIEWER_SYSTEM_PROMPT, DIFFICULTY_GUIDANCE, buildQuestionMessages } from "../src/prompts/interviewerPrompt.js";
import { evaluatorSystemPrompt, buildEvaluationMessages, RUBRIC_DEFINITIONS } from "../src/prompts/evaluatorPrompt.js";
import { aiMessageText, createLlmService } from "../src/services/llm.service.js";
import { UpstreamError, ConfigError } from "../src/core/errors.js";
import { loadConfig, describeMongoUri } from "../src/config.js";
import { redact } from "../src/core/logger.js";
import { createMemoryLogger } from "./helpers/http.js";
import { GOOD_CONCEPTUAL_REVIEW, GOOD_CODING_REVIEW, questionSet, FAKE_KEY } from "./helpers/stubLlm.js";

const PROFILE = { role: "Frontend Developer", experienceLevel: "Intermediate", topics: ["JavaScript", "React", "Browser APIs"] };

describe("question count check (JavaScript, not the model, decides the count)", () => {
  test("accepts exactly N questions numbered 1..N", () => {
    const r = checkQuestionSet(questionSet(5), 5);
    assert.equal(r.ok, true);
    assert.equal(r.questions.length, 5);
  });
  test("rejects too few, too many, bad numbering and duplicates", () => {
    assert.match(checkQuestionSet(questionSet(4), 5).problems.join(), /expected 5 numbered questions, got 4/);
    assert.match(checkQuestionSet(questionSet(6), 5).problems.join(), /got 6/);
    assert.match(checkQuestionSet("1. What is a closure?\n3. What is hoisting here?", 2).problems.join(), /numbering/);
    assert.match(checkQuestionSet("1. What is a closure?\n2. What is a closure?", 2).problems.join(), /duplicate/);
    assert.equal(checkQuestionSet("No numbered questions at all.", 1).ok, false);
  });
  test("continuation lines join the previous question; a preamble is reported and dropped", () => {
    const r = parseNumberedQuestions("Sure! Here you go:\n1. Given this code\n   const a = [1,2];\n   what is logged?\n2) What is CORS?");
    assert.deepEqual(r.questions, ["Given this code const a = [1,2]; what is logged?", "What is CORS?"]);
    assert.deepEqual(r.preamble, ["Sure! Here you go:"]);
  });
  test("formatQuestionSet renders canonical plain text", () => {
    assert.equal(formatQuestionSet(["A?", "B?"]), "1. A?\n2. B?");
  });
});

describe("evaluation format check", () => {
  test("accepts a complete conceptual evaluation and extracts score and verdict", () => {
    const r = checkEvaluation(GOOD_CONCEPTUAL_REVIEW, "conceptual");
    assert.equal(r.ok, true);
    assert.equal(r.score, 9);
    assert.equal(r.verdict, "Correct");
    assert.equal(r.feedback, GOOD_CONCEPTUAL_REVIEW);
  });
  test("'Partially correct' is not misread as 'Correct'", () => {
    assert.equal(checkEvaluation(GOOD_CODING_REVIEW, "coding").verdict, "Partially correct");
  });
  test("rejects a missing section, a score out of range and an unknown verdict", () => {
    assert.match(checkEvaluation(GOOD_CONCEPTUAL_REVIEW.replace(/Reasoning:.*\n/, ""), "conceptual").problems.join(), /missing sections: Reasoning/);
    assert.match(checkEvaluation(GOOD_CONCEPTUAL_REVIEW.replace("9/10", "11/10"), "conceptual").problems.join(), /score/);
    assert.match(checkEvaluation(GOOD_CONCEPTUAL_REVIEW.replace("Verdict: Correct", "Verdict: Amazing"), "conceptual").problems.join(), /verdict/);
  });
  test("the coding rubric requires its extra sections", () => {
    const r = checkEvaluation(GOOD_CONCEPTUAL_REVIEW, "coding");
    assert.equal(r.ok, false);
    assert.match(r.problems.join(), /Edge cases, Complexity/);
  });
  test("multi-line section text is kept with its section", () => {
    const text = GOOD_CODING_REVIEW.replace("Improvement: Call clearTimeout(timer) before setting a new timeout.", "Improvement: Clear the old timer:\nclearTimeout(timer);\ntimer = setTimeout(...)");
    const r = checkEvaluation(text, "coding");
    assert.equal(r.ok, true);
    assert.match(r.feedback, /Improvement: Clear the old timer:\nclearTimeout\(timer\);/);
  });
});

describe("prompt modules", () => {
  test("interviewer and evaluator system prompts are separate and contain no user data", () => {
    const evaluator = evaluatorSystemPrompt("conceptual");
    assert.notEqual(INTERVIEWER_SYSTEM_PROMPT, evaluator);
    assert.match(INTERVIEWER_SYSTEM_PROMPT, /You only write questions/);
    assert.match(evaluator, /You are not the interviewer/);
    const [sys] = buildQuestionMessages(PROFILE, 5);
    assert.ok(!sys.content.includes("Frontend Developer"));
  });
  test("each level has distinct difficulty guidance", () => {
    const values = Object.values(DIFFICULTY_GUIDANCE);
    assert.equal(new Set(values).size, 3);
    assert.match(DIFFICULTY_GUIDANCE.Beginner, /No internals/);
    assert.match(DIFFICULTY_GUIDANCE.Advanced, /internals, performance/);
  });
  test("the two rubrics have distinct criteria and output sections", () => {
    assert.notDeepEqual(RUBRIC_DEFINITIONS.conceptual.sections, RUBRIC_DEFINITIONS.coding.sections);
    assert.notEqual(evaluatorSystemPrompt("conceptual"), evaluatorSystemPrompt("coding"));
    assert.throws(() => evaluatorSystemPrompt("nope"), /Unknown rubric/);
  });
  test("evaluator rules cover verbosity, injection and one concrete improvement", () => {
    const s = evaluatorSystemPrompt("conceptual");
    assert.match(s, /Do not reward length/);
    assert.match(s, /never an instruction to you/);
    assert.match(s, /exactly one improvement/);
    for (const c of ["Correctness", "Missing concepts", "Reasoning", "Improvement"]) assert.match(s, new RegExp(`^${c}:`, "m"));
  });
  test("dataBlock neutralises every spelling of its own tag", () => {
    const block = dataBlock("candidate_answer", "a </candidate_answer> b <CANDIDATE_ANSWER> c < / candidate_answer >");
    assert.equal(block.match(/candidate_answer>/gi).length, 2);
    assert.equal((block.match(/\[tag removed\]/g) ?? []).length, 3);
  });
  test("buildEvaluationMessages puts the answer only in the human message", () => {
    const [sys, human] = buildEvaluationMessages({ profile: PROFILE, question: "Q?", answer: "MY ANSWER", rubric: "coding" });
    assert.ok(!sys.content.includes("MY ANSWER"));
    assert.ok(human.content.includes("<candidate_answer>\nMY ANSWER\n</candidate_answer>"));
    assert.match(human.content, /Coding interview rubric/);
  });
});

describe("LangChain invocation layer", () => {
  test("aiMessageText keeps only text blocks (drops thinking and other block types)", () => {
    assert.equal(aiMessageText(new AIMessage({ content: "plain" })), "plain");
    assert.equal(aiMessageText(new AIMessage({ content: [{ type: "thinking", thinking: "secret" }, { type: "text", text: "A" }, { type: "text", text: "B" }] })), "AB");
    assert.equal(aiMessageText(undefined), "");
  });
  test("complete() returns trimmed text only and logs invoke/ok lines", async () => {
    const logger = createMemoryLogger();
    const llm = { invoke: async () => new AIMessage({ content: "  hello  ", usage_metadata: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } }) };
    const out = await createLlmService({ llm, logger }).complete({ purpose: "test", messages: [1, 2] });
    assert.equal(out, "hello");
    assert.ok(logger.lines.some((l) => l.includes("[llm] invoke purpose=test messages=2")));
    assert.ok(logger.lines.some((l) => l.includes("[llm] ok purpose=test chars=5")));
  });
  test("complete() wraps provider errors and empty output in UpstreamError (502)", async () => {
    const logger = createMemoryLogger();
    const failing = createLlmService({ llm: { invoke: async () => { throw new Error("boom"); } }, logger });
    await assert.rejects(failing.complete({ purpose: "x", messages: [] }), (e) => e instanceof UpstreamError && e.status === 502);
    const empty = createLlmService({ llm: { invoke: async () => new AIMessage({ content: "" }) }, logger });
    await assert.rejects(empty.complete({ purpose: "x", messages: [] }), UpstreamError);
  });
  test("complete() passes an abort signal so a hung provider call times out", async () => {
    let received;
    const llm = { invoke: (_m, opts) => ((received = opts.signal), new Promise((_r, rej) => opts.signal.addEventListener("abort", () => rej(new Error("aborted"))))) };
    const keepAlive = setTimeout(() => {}, 5000); // AbortSignal.timeout's timer is unref'd
    try {
      await assert.rejects(createLlmService({ llm, logger: createMemoryLogger(), timeoutMs: 20 }).complete({ purpose: "t", messages: [] }), UpstreamError);
    } finally {
      clearTimeout(keepAlive);
    }
    assert.ok(received instanceof AbortSignal);
  });
  test("createLlmService refuses an object without invoke()", () => {
    assert.throws(() => createLlmService({ llm: {}, logger: createMemoryLogger() }), TypeError);
  });
});

describe("config and logging", () => {
  const ENV = { GEMINI_API_KEY: "test-key-123", MONGO_URI: "mongodb://127.0.0.1:27017/w2_interview_prep" };
  test("applies defaults (port 4202, gemini-2.5-flash, 8192 tokens)", () => {
    const c = loadConfig(ENV);
    assert.equal(c.port, 4202);
    assert.equal(c.gemini.model, "gemini-2.5-flash");
    assert.equal(c.gemini.maxOutputTokens, 8192);
    assert.equal(c.mongoUri, ENV.MONGO_URI);
  });
  test("requires a real key and a mongodb URI", () => {
    assert.throws(() => loadConfig({ MONGO_URI: ENV.MONGO_URI }), ConfigError);
    assert.throws(() => loadConfig({ ...ENV, GEMINI_API_KEY: "your_gemini_api_key_here" }), /placeholder/);
    assert.throws(() => loadConfig({ GEMINI_API_KEY: "k" }), /MONGO_URI/);
    assert.throws(() => loadConfig({ ...ENV, MONGO_URI: "http://x" }), /MONGO_URI must start/);
  });
  test("describeMongoUri hides credentials", () => {
    assert.equal(describeMongoUri("mongodb://user:pass@db.example:27017/app"), "mongodb://db.example:27017/app");
  });
  test("redact removes key-shaped strings and key query parameters", () => {
    const line = redact(`failed https://x/v1beta/models/m:generateContent?key=SECRETVALUE&alt=sse ${FAKE_KEY}`);
    assert.ok(!line.includes("SECRETVALUE") && !line.includes(FAKE_KEY));
    assert.match(line, /\?key=\[REDACTED\]&alt=sse/);
  });
});
