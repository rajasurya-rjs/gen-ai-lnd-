import "dotenv/config";
import { describeMongoUri, loadConfig } from "./config.js";
import { createLogger } from "./core/logger.js";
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
  logger.error(`[db] could not connect to ${describeMongoUri(config.mongoUri)}: ${err.message}`);
  logger.error("Start MongoDB (e.g. `brew services start mongodb-community`) or set MONGO_URI in .env.");
  process.exit(1);
}

const llm = createChatModel(config.gemini); // created once, reused by every request
const app = createApp({ llm, logger, timeoutMs: config.gemini.timeoutMs });

const server = app.listen(config.port, () => {
  logger.info(
    `Interview Prep API listening on http://localhost:${config.port} (model: ${config.gemini.model}, db: ${describeMongoUri(config.mongoUri)}, API key configured)`
  );
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    logger.warn(`[server] received ${signal}, shutting down`);
    server.close(async () => {
      await disconnectDatabase().catch(() => {});
      process.exit(0);
    });
  });
}
