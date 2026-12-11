import "dotenv/config";
import { loadConfig } from "./config.js";
import { createLogger } from "./core/logger.js";
import { createChatModel } from "./llm/chatModel.js";
import { createSearchTool } from "./tools/searchTool.js";
import { createShoppingAgent } from "./agent/shoppingAgent.js";
import { createApp } from "./app.js";

const logger = createLogger();

let config;
try {
  config = loadConfig();
} catch (err) {
  logger.error(err.message);
  process.exit(1);
}

const agent = createShoppingAgent({
  model: createChatModel(config.gemini),
  searchTool: createSearchTool(config.tavily),
});
const app = createApp({ agent, logger, timeoutMs: config.gemini.timeoutMs });

const server = app.listen(config.port, () => {
  logger.info(`Shopping Advisor listening on http://localhost:${config.port} (model: ${config.gemini.model}, tools: search_product, filter_products, check_stock, calculate_bundle_price, tavily_search)`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
