import "dotenv/config";
import { loadConfig } from "./config.js";
import { createLogger } from "./core/logger.js";
import { createChatModel } from "./llm/chatModel.js";
import { createSearchTool } from "./tools/searchTool.js";
import { createCareerAgent } from "./agent/careerAgent.js";
import { buildCareerSystemPrompt } from "./prompts/careerPrompt.js";
import { createApp } from "./app.js";

const logger = createLogger();

let config;
try {
  config = loadConfig();
} catch (err) {
  logger.error(err.message);
  process.exit(1);
}

const agent = createCareerAgent({
  model: createChatModel(config.gemini),
  searchTool: createSearchTool(config.tavily),
  systemPrompt: buildCareerSystemPrompt(),
});
const app = createApp({ agent, logger, timeoutMs: config.gemini.timeoutMs });

const server = app.listen(config.port, () => {
  logger.info(`Career Research Assistant listening on http://localhost:${config.port} (model: ${config.gemini.model}, tools: tavily_search; Gemini + Tavily keys configured)`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
