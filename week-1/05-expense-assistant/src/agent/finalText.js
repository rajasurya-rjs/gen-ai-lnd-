/**
 * Helpers for reading an agent run. `agent.invoke()` returns the whole message
 * history (user -> AI tool request -> tool result -> ... -> final AI answer).
 * Clients must only ever receive the text of that final AI message.
 */

const typeOf = (message) => message?.type ?? message?._getType?.();

/** Text of one message; content may be a plain string or an array of content blocks. */
export function messageText(message) {
  if (!message) return "";
  const { content } = message;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((block) => block?.type === "text" && typeof block.text === "string")
      .map((block) => block.text)
      .join("");
  }
  return typeof message.text === "string" ? message.text : "";
}

/**
 * Final answer = the last message, only if it is an AI message that is not
 * itself asking for more tool calls. Anything else counts as "no answer".
 */
export function extractFinalText(messages = []) {
  const last = messages.at(-1);
  if (typeOf(last) !== "ai") return "";
  if (Array.isArray(last.tool_calls) && last.tool_calls.length > 0) return "";
  return messageText(last).trim();
}

/** Every tool call the model requested, in order: `[{ name, args }]`. */
export function listToolCalls(messages = []) {
  return messages
    .filter((m) => typeOf(m) === "ai" && Array.isArray(m.tool_calls))
    .flatMap((m) => m.tool_calls.map(({ name, args }) => ({ name, args })));
}

/** Every tool result message: `[{ name, status, content }]` (content as a string). */
export function listToolResults(messages = []) {
  return messages
    .filter((m) => typeOf(m) === "tool")
    .map((m) => ({ name: m.name, status: m.status ?? "success", content: messageText(m) }));
}
