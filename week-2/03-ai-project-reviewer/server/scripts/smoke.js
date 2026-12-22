// Connectivity check: one harmless llm.invoke() through the same model factory the server uses.
import "dotenv/config";
import { loadConfig } from "../src/config.js";
import { createChatModel } from "../src/llm/chatModel.js";
import { redact } from "../src/core/logger.js";

try {
  const config = loadConfig();
  const llm = createChatModel(config.gemini);
  const message = await llm.invoke("Say hello in five words.");
  console.log(`model: ${config.gemini.model} | AIMessage type: ${message.type} | text: ${message.text}`);
} catch (err) {
  console.error("Smoke test failed:", redact(err.message));
  process.exitCode = 1;
}
