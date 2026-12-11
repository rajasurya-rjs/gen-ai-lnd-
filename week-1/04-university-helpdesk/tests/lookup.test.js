import { test } from "node:test";
import assert from "node:assert/strict";
import { getUniversityInformation, normaliseTopic } from "../src/tools/universityLookup.js";
import { universityInformationTool } from "../src/tools/universityInformationTool.js";
import { universityInformation } from "../src/data/universityInformation.js";

test("exact topics return the stored information", () => {
  for (const record of universityInformation) {
    assert.deepEqual(getUniversityInformation(record.topic), { found: true, topic: record.topic, information: record.information });
  }
});

test("case, spaces and common variants are normalised", () => {
  assert.equal(getUniversityInformation("  LIBRARY ").topic, "library");
  assert.equal(getUniversityInformation("exams").topic, "examination");
  assert.equal(getUniversityInformation("End-term examinations").topic, "examination");
  assert.equal(getUniversityInformation("fee payment").topic, "fees");
  assert.equal(getUniversityInformation("late submissions").topic, "assignments");
  assert.equal(getUniversityInformation("merit scholarship").topic, "scholarship");
  assert.equal(getUniversityInformation("library opening hours").topic, "library");
  assert.equal(normaliseTopic(" Fee_Payment! "), "fee payment");
});

test("unknown topics return an explicit not-found result, never invented data", () => {
  for (const topic of ["hostel wifi", "wifi password", "canteen", "", "   "]) {
    const result = getUniversityInformation(topic);
    assert.equal(result.found, false);
    assert.equal(result.information, undefined);
    assert.deepEqual(result.availableTopics, ["attendance", "examination", "fees", "library", "assignments", "scholarship"]);
  }
});

test("the lookup reads whatever data it is given (no answers baked into code)", () => {
  const data = [{ topic: "library", information: "The library is open 24 hours." }];
  assert.equal(getUniversityInformation("library", data).information, "The library is open 24 hours.");
});

test("tool metadata: name, description and zod schema", () => {
  assert.equal(universityInformationTool.name, "get_university_information");
  assert.match(universityInformationTool.description, /attendance, examination, fees, library, assignments, scholarship/);
  assert.ok(universityInformationTool.schema.shape.topic);
});

test("tool.invoke with valid, unknown and invalid arguments", async () => {
  assert.deepEqual(JSON.parse(await universityInformationTool.invoke({ topic: "fees" })), {
    found: true,
    topic: "fees",
    information: "The semester fee payment deadline is December 5.",
  });
  assert.equal(JSON.parse(await universityInformationTool.invoke({ topic: "hostel" })).found, false);
  await assert.rejects(universityInformationTool.invoke({ topic: 42 }), /did not match expected schema/);
  await assert.rejects(universityInformationTool.invoke({}), /did not match expected schema/);
});
