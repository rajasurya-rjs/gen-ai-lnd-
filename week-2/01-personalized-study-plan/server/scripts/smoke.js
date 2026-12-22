// Connectivity check: one harmless llm.invoke() with the configured model; prints the AIMessage type and text.
import "dotenv/config";
import { loadConfig } from "../src/config.js";
import { createLlm, aiMessageText } from "../src/services/llm.service.js";

try {
  const config = loadConfig();
  const llm = createLlm(config.gemini);
  const message = await llm.invoke("Say hello in five words.");
  console.log(`model: ${config.gemini.model} | AIMessage type: ${message.type} | text: ${aiMessageText(message)}`);
} catch (err) {
  console.error("Smoke test failed:", err.name, err.message);
  process.exitCode = 1;
}
