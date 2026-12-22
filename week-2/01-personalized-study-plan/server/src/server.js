import "dotenv/config";
import { loadConfig } from "./config.js";
import { createLogger } from "./core/logger.js";
import { connectDB } from "./db/connect.js";
import { createLlm } from "./services/llm.service.js";
import { createApp } from "./app.js";

// Bootstrap only: dotenv -> validate config -> connect MongoDB -> build the LLM once -> createApp -> listen.
const logger = createLogger();

let config;
try {
  config = loadConfig();
} catch (err) {
  logger.error(err.message);
  process.exit(1);
}

try {
  await connectDB(config.mongoUri, logger);
} catch (err) {
  logger.error(`[db] MongoDB connection failed: ${err.name}: ${err.message}`);
  process.exit(1);
}

const llm = createLlm(config.gemini); // created once, reused by the planner and the assistant
const app = createApp({ llm, logger, timeoutMs: config.gemini.timeoutMs, clientOrigin: config.clientOrigin });

const server = app.listen(config.port, () => {
  logger.info(
    `StudyPilot API listening on http://localhost:${config.port} (model: ${config.gemini.model}, maxOutputTokens: ${config.gemini.maxOutputTokens}, API key configured, CORS origin: ${config.clientOrigin})`,
  );
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
