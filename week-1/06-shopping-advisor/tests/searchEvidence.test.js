import { test } from "node:test";
import assert from "node:assert/strict";
import { collectSearchEvidence, removeUnverifiedLinks, normaliseUrl, removeUnverifiedDomainCitations } from "../src/agent/searchEvidence.js";

const ok = (urls) => ({ name: "tavily_search", status: "success", content: JSON.stringify({ query: "q", results: urls.map((url) => ({ url, title: "t", content: "c" })) }) });
const failed = { name: "tavily_search", status: "success", content: JSON.stringify({ error: "Request failed with status 401" }) };

test("collectSearchEvidence counts successes, failures and unique URLs", () => {
  const ev = collectSearchEvidence([ok(["https://a.com/x", "https://b.com/"]), failed, ok(["https://a.com/x/"]), { name: "other", content: "{}" }]);
  assert.equal(ev.searches, 3);
  assert.equal(ev.successful, 2);
  assert.equal(ev.failed, 1);
  assert.deepEqual(ev.urls, ["https://a.com/x", "https://b.com/"]);
  assert.match(ev.errors[0], /401/);
});

test("an empty result list or schema-rejected call counts as a failed search", () => {
  const ev = collectSearchEvidence([ok([]), { name: "tavily_search", status: "error", content: "Error invoking tool" }]);
  assert.equal(ev.failed, 2);
  assert.equal(ev.successful, 0);
});

test("removeUnverifiedLinks keeps retrieved links and strips invented ones", () => {
  const text = "See https://a.com/x. Also [Jobs](https://fake.example/jobs) and https://b.com/ and https://made-up.io/page, ok";
  const { text: cleaned, removed, citedCount } = removeUnverifiedLinks(text, ["https://a.com/x", "https://b.com"]);
  assert.equal(cleaned, "See https://a.com/x. Also Jobs (unverified link removed) and https://b.com/ and [unverified link removed], ok");
  assert.deepEqual(removed, ["https://fake.example/jobs", "https://made-up.io/page"]);
  assert.equal(citedCount, 2);
});

test("retrieved markdown links are kept untouched", () => {
  const text = "[Report](https://a.com/x)";
  assert.equal(removeUnverifiedLinks(text, ["https://a.com/x"]).text, text);
});

test("normaliseUrl ignores trailing slash, punctuation, fragment and host case", () => {
  assert.equal(normaliseUrl("https://A.com/path/#frag"), normaliseUrl("https://a.com/path"));
  assert.equal(normaliseUrl("https://a.com/p)."), "https://a.com/p)");
});

test("removeUnverifiedDomainCitations keeps retrieved domains and drops the rest", () => {
  const text = "- Git is required (glassdoor.co.in, naukri.com).\n- SQL (indeed.com)\n- Learn Node.js basics (Node.js)\n- Mixed (www.glassdoor.co.in)";
  const { text: cleaned, removed } = removeUnverifiedDomainCitations(text, ["https://www.glassdoor.co.in/Job/x", "https://de.indeed.com/q"]);
  assert.equal(cleaned, "- Git is required (glassdoor.co.in).\n- SQL (indeed.com)\n- Learn Node.js basics (Node.js)\n- Mixed (glassdoor.co.in)");
  assert.deepEqual(removed, ["naukri.com"]);
});

test("with no retrieved URLs every domain citation is removed", () => {
  const { text, removed } = removeUnverifiedDomainCitations("- Node.js is common (naukri.com)\n- Git (indeed.com, naukri.com)", []);
  assert.equal(text, "- Node.js is common\n- Git");
  assert.deepEqual(removed, ["naukri.com", "indeed.com", "naukri.com"]);
});
