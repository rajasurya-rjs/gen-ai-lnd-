import { ChatGoogleGenerativeAI } from "@langchain/google-genai";

/**
 * THE single LangChain chat model for the process (the course starter's
 * llm.service, now configured from env instead of a hard-coded model name).
 * server.js builds it once and injects it into createApp(); the planner and
 * the assistant chat both reuse this same instance. Tests inject a stub with
 * the same `invoke(messages) -> AIMessage` contract instead.
 */
export function createLlm({ apiKey, model, temperature, maxOutputTokens }) {
  if (!apiKey) throw new Error("Missing GEMINI_API_KEY");
  return new ChatGoogleGenerativeAI({
    model, // GEMINI_MODEL, default gemini-2.5-flash
    apiKey,
    temperature,
    maxOutputTokens, // >= 4096: gemini-2.5-flash spends part of the budget on thinking
    maxRetries: 1,
  });
}

/** Text of an AIMessage (content may be a string or an array of content blocks). */
export function aiMessageText(message) {
  if (!message) return "";
  if (typeof message.content === "string") return message.content;
  if (Array.isArray(message.content)) {
    return message.content.filter((b) => b?.type === "text").map((b) => b.text ?? "").join("");
  }
  return typeof message.text === "string" ? message.text : "";
}
