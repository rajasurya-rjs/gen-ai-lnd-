// Store tools on their own (no AI), then one live agent question.
import "dotenv/config";
import { loadConfig } from "../src/config.js";
import { createLogger } from "../src/core/logger.js";
import { createChatModel } from "../src/llm/chatModel.js";
import { createSearchTool } from "../src/tools/searchTool.js";
import { createShoppingAgent } from "../src/agent/shoppingAgent.js";
import { searchProductTool, filterProductsTool, checkStockTool } from "../src/tools/storeTools.js";
import { runAgent } from "../src/agent/runAgent.js";

const logger = createLogger();
try {
  console.log("search_product ->", await searchProductTool.invoke({ productName: "MacBook Air" }));
  console.log("filter_products ->", await filterProductsTool.invoke({ category: "laptop", maxPrice: 60000, minRamGB: 16 }));
  console.log("check_stock ->", await checkStockTool.invoke({ productName: "Dell Inspiron" }));
  const config = loadConfig();
  const agent = createShoppingAgent({ model: createChatModel(config.gemini), searchTool: createSearchTool(config.tavily) });
  const { text } = await runAgent({ agent, prompt: "Is Dell Inspiron available?", logger, timeoutMs: config.gemini.timeoutMs });
  console.log("Agent answer:", text);
} catch (err) {
  console.error("Smoke test failed:", err.message);
  process.exitCode = 1;
}
