import { ChatGoogleGenerativeAI } from "@langchain/google-genai";

/**
 * One reusable LangChain chat model for the whole process (the integration
 * used in class 3 / StudyPilot). Built once in server.js and injected into the
 * app, so tests can pass a stub with the same `invoke()` contract instead.
 */
export function createChatModel({ apiKey, model, temperature, maxOutputTokens }) {
  return new ChatGoogleGenerativeAI({
    model,
    apiKey,
    temperature,
    maxOutputTokens, // >= 4096: gemini-2.5-flash spends part of the budget on thinking
    maxRetries: 1,
  });
}
