import { ChatGoogleGenerativeAI } from "@langchain/google-genai";

/**
 * One reusable LangChain chat model for the whole process (the class-4 StudyPilot
 * integration). The model itself is stateless: it only sees the messages that
 * the tutor service passes to `invoke()` on each request.
 */
export function createChatModel({ apiKey, model, temperature, maxOutputTokens }) {
  return new ChatGoogleGenerativeAI({
    model,
    apiKey,
    temperature,
    maxOutputTokens, // gemini-2.5-flash spends part of this budget on thinking
    maxRetries: 1,
  });
}
