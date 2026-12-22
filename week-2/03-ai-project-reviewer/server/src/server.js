import "dotenv/config";
import { loadConfig, describeMongoUri } from "./config.js";
import { createLogger, redact } from "./core/logger.js";
import { connectDatabase, disconnectDatabase } from "./db/connect.js";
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

try {
  await connectDatabase(config.mongoUri, { logger });
} catch (err) {
  logger.error(`[db] could not connect to ${describeMongoUri(config.mongoUri)}: ${redact(err.message)}`);
  process.exit(1);
}

const llm = createChatModel(config.gemini); // created once, reused by every request
const app = createApp({
  llm,
  logger,
  timeoutMs: config.gemini.timeoutMs,
  modelName: config.gemini.model,
  clientOrigin: config.clientOrigin,
});

const server = app.listen(config.port, () => {
  logger.info(
    `AI Project Review API listening on http://localhost:${config.port} (model: ${config.gemini.model}, API key configured, db: ${describeMongoUri(config.mongoUri)})`
  );
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(async () => {
    await disconnectDatabase();
    process.exit(0);
  }));
}
