import { AIMessage } from "@langchain/core/messages";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";

/**
 * A fake chat model for tests. It plays back a script of AIMessages (some
 * containing tool_calls), so the REAL createAgent loop runs and the REAL tools
 * execute without any network call. Items that are Errors are thrown.
 */
export class ScriptedChatModel extends BaseChatModel {
  constructor(script) {
    super({});
    this.script = [...script];
    this.received = []; // messages the "model" saw on each turn
    this.boundToolNames = [];
  }

  _llmType() {
    return "scripted";
  }

  bindTools(tools) {
    this.boundToolNames = tools.map((t) => t.name);
    return this;
  }

  async _generate(messages) {
    this.received.push(messages);
    const next = this.script.shift() ?? new AIMessage("");
    if (next instanceof Error) throw next;
    return { generations: [{ message: next, text: typeof next.content === "string" ? next.content : "" }] };
  }
}

let n = 0;
/** AIMessage that requests the given tool calls: callTools(["get_x", { a: 1 }], ...) */
export const callTools = (...calls) =>
  new AIMessage({ content: "", tool_calls: calls.map(([name, args]) => ({ id: `call_${++n}`, name, args, type: "tool_call" })) });

export const answer = (text) => new AIMessage({ content: text });
