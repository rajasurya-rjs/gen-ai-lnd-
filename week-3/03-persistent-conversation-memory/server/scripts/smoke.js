// Connectivity check: one harmless llm.invoke() and a look at the returned AIMessage.
import "dotenv/config";
import { loadConfig } from "../src/config.js";
import { createChatModel } from "../src/llm/chatModel.js";

try {
  const config = loadConfig();
  const llm = createChatModel(config.gemini);
  const message = await llm.invoke("Say hello in five words.");
  console.log("AIMessage type:", message.type ?? message.getType?.(), "| text:", message.text);
} catch (err) {
  console.error("Smoke test failed:", err.message);
  process.exitCode = 1;
}
