import { test } from "node:test";
import assert from "node:assert/strict";
import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { extractFinalText, messageText, listToolCalls, listToolResults } from "../src/agent/finalText.js";

const history = [
  new HumanMessage("question"),
  new AIMessage({ content: "", tool_calls: [{ id: "1", name: "tool_a", args: { x: 1 } }] }),
  new ToolMessage({ content: '{"secret":"raw tool data"}', tool_call_id: "1", name: "tool_a" }),
  new AIMessage({ content: [{ type: "text", text: "Final " }, { type: "text", text: "answer." }] }),
];

test("extractFinalText returns only the last AI message's text", () => {
  assert.equal(extractFinalText(history), "Final answer.");
});

test("extractFinalText returns '' when the run did not end on a plain AI answer", () => {
  assert.equal(extractFinalText([]), "");
  assert.equal(extractFinalText(history.slice(0, 3)), ""); // ends on a tool message
  assert.equal(extractFinalText(history.slice(0, 2)), ""); // ends on a tool request
  assert.equal(extractFinalText([new AIMessage("   ")]), "");
});

test("messageText ignores non-text content blocks", () => {
  assert.equal(messageText(new AIMessage({ content: [{ type: "reasoning", reasoning: "hidden" }, { type: "text", text: "shown" }] })), "shown");
  assert.equal(messageText({ content: "plain" }), "plain");
  assert.equal(messageText(null), "");
});

test("listToolCalls / listToolResults read the trace", () => {
  assert.deepEqual(listToolCalls(history), [{ name: "tool_a", args: { x: 1 } }]);
  assert.deepEqual(listToolResults(history), [{ name: "tool_a", status: "success", content: '{"secret":"raw tool data"}' }]);
});
