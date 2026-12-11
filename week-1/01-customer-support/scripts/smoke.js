// Connectivity check: one harmless prompt through the same client the server uses.
import "dotenv/config";
import { loadConfig } from "../src/config.js";
import { createGeminiTextGenerator } from "../src/llm/geminiClient.js";

try {
  const config = loadConfig();
  const generator = createGeminiTextGenerator(config.gemini);
  const text = await generator.generateText({ systemInstruction: "Reply briefly.", prompt: "Say hello in five words." });
  console.log(`Model ${config.gemini.model} replied: ${text.trim()}`);
} catch (err) {
  console.error("Smoke test failed:", err.message);
  process.exitCode = 1;
}
