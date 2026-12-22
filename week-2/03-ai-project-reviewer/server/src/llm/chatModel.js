import { ChatGoogleGenerativeAI } from "@langchain/google-genai";

/**
 * One reusable LangChain chat model for the whole process (the class-3 /
 * StudyPilot integration). Every service receives this instance by injection
 * and only relies on `invoke(messages, { signal }) -> AIMessage`, so tests can
 * swap in a stub with the same contract.
 */
export function createChatModel({ apiKey, model, temperature, maxOutputTokens }) {
  return new ChatGoogleGenerativeAI({
    model,
    apiKey,
    temperature, // low: more consistent, evidence-bound wording
    maxOutputTokens, // generous: 2.5-flash spends part of the budget on thinking
    maxRetries: 1,
  });
}
