// Connectivity check: one direct Tavily search (no AI) and one harmless model call.
import "dotenv/config";
import { loadConfig } from "../src/config.js";
import { createChatModel } from "../src/llm/chatModel.js";
import { createSearchTool } from "../src/tools/searchTool.js";

try {
  const config = loadConfig();
  const search = createSearchTool(config.tavily);
  const raw = await search.invoke({ query: "backend developer fresher skills India" });
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  console.log("Tavily:", parsed.error ? `error: ${parsed.error}` : parsed.results.map((r) => r.url));
  const message = await createChatModel(config.gemini).invoke("Say hello in five words.");
  console.log("Gemini:", message.text);
} catch (err) {
  console.error("Smoke test failed:", err.message);
  process.exitCode = 1;
}
