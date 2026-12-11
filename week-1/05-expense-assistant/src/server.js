import "dotenv/config";
import { loadConfig } from "./config.js";
import { createLogger } from "./core/logger.js";
import { createChatModel } from "./llm/chatModel.js";
import { createExpenseStore } from "./data/expenseStore.js";
import { createExpenseTools } from "./tools/expenseTools.js";
import { createExpenseAgent } from "./agent/expenseAgent.js";
import { createApp } from "./app.js";

const logger = createLogger();

let config;
try {
  config = loadConfig();
} catch (err) {
  logger.error(err.message);
  process.exit(1);
}

const store = createExpenseStore(); // in-memory; resets on restart
const tools = createExpenseTools(store);
const agent = createExpenseAgent({ model: createChatModel(config.gemini), tools });
const app = createApp({ agent, logger, timeoutMs: config.gemini.timeoutMs });

const server = app.listen(config.port, () => {
  logger.info(`Smart Expense Assistant listening on http://localhost:${config.port} (model: ${config.gemini.model}, tools: ${tools.map((t) => t.name).join(", ")})`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
