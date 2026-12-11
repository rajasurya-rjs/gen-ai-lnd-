import { ChatGoogle } from "@langchain/google";

/**
 * One reusable LangChain chat model for the whole process. ChatGoogle gives
 * the common chat-model interface (`invoke` -> AIMessage) on top of Gemini.
 */
export function createChatModel({ apiKey, model, temperature, maxOutputTokens }) {
  return new ChatGoogle({
    model,
    apiKey,
    temperature, // low: more consistent grading, not "more correct" grading
    maxOutputTokens,
    maxRetries: 1,
  });
}
