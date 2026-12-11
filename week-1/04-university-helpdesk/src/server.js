import "dotenv/config";
import { loadConfig } from "./config.js";
import { createLogger } from "./core/logger.js";
import { createChatModel } from "./llm/chatModel.js";
import { createHelpdeskAgent } from "./agent/helpdeskAgent.js";
import { createApp } from "./app.js";

const logger = createLogger();

let config;
try {
  config = loadConfig();
} catch (err) {
  logger.error(err.message);
  process.exit(1);
}

const model = createChatModel(config.gemini);
const agent = createHelpdeskAgent({ model });
const app = createApp({ agent, logger, timeoutMs: config.gemini.timeoutMs });

const server = app.listen(config.port, () => {
  logger.info(`University Helpdesk Agent listening on http://localhost:${config.port} (model: ${config.gemini.model}, tools: get_university_information)`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
