import "dotenv/config";
import { loadConfig } from "./config.js";
import { createLogger } from "./core/logger.js";
import { createChatModel } from "./llm/chatModel.js";
import { createApp } from "./app.js";

const logger = createLogger();

let config;
try {
  config = loadConfig();
} catch (err) {
  logger.error(err.message);
  process.exit(1);
}

const llm = createChatModel(config.gemini); // created once, reused by every request
const app = createApp({ llm, logger, timeoutMs: config.gemini.timeoutMs });

const server = app.listen(config.port, () => {
  logger.info(`Interview Feedback System listening on http://localhost:${config.port} (model: ${config.gemini.model}, API key configured)`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
