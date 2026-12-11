import { GoogleGenAI } from "@google/genai";

/**
 * Creates ONE reusable Gemini SDK client and exposes a small `generateText`
 * function. Services depend on this function, not on the SDK, so tests can
 * pass a stub instead of calling the paid API.
 *
 * @param {object} options
 * @param {object} [options.client] inject a pre-built client (tests)
 */
export function createGeminiTextGenerator({ apiKey, model, timeoutMs, temperature, maxOutputTokens, client }) {
  const ai = client ?? new GoogleGenAI({ apiKey, httpOptions: { timeout: timeoutMs } });

  return {
    model,
    async generateText({ systemInstruction, prompt }) {
      const result = await ai.models.generateContent({
        model,
        contents: prompt,
        config: { systemInstruction, temperature, maxOutputTokens },
      });
      // `result.text` joins the text parts of the first candidate; it is
      // undefined when the model returned nothing (e.g. safety block).
      return result?.text ?? "";
    },
  };
}
