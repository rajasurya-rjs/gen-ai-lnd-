// Connectivity check: one harmless llm.invoke() through the same LangChain model
// the server uses, printing only the AIMessage type and text (never metadata or keys).
import "dotenv/config";
import { HumanMessage } from "@langchain/core/messages";
import { loadConfig } from "../src/config.js";
import { createChatModel } from "../src/llm/chatModel.js";
import { aiMessageText } from "../src/services/llm.service.js";

try {
  const config = loadConfig();
  const llm = createChatModel(config.gemini);
  const message = await llm.invoke([new HumanMessage("Reply with exactly five words about interview practice.")]);
  console.log(`model: ${config.gemini.model} | AIMessage type: ${message.type} | text: ${aiMessageText(message).trim()}`);
} catch (err) {
  console.error("Smoke test failed:", err.message);
  process.exitCode = 1;
}
