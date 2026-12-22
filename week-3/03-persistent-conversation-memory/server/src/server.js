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
  await connectDatabase(config.mongo.uri, { logger, serverSelectionTimeoutMS: config.mongo.serverSelectionTimeoutMS });
  logger.info(`[db] connected to MongoDB ${describeMongoUri(config.mongo.uri)} (indexes ensured)`);
} catch (err) {
  logger.error(`[db] cannot connect to MongoDB ${describeMongoUri(config.mongo.uri)}: ${err.message}. Is mongod running?`);
  process.exit(1);
}

// One model instance per process, reused by every request.
const llm = createChatModel(config.gemini);
const app = createApp({ llm, logger, timeoutMs: config.gemini.timeoutMs, logInputPreview: config.logModelInputPreview });

const server = app.listen(config.port, () => {
  logger.info(`Persistent tutor listening on http://localhost:${config.port} (store: MongoDB, model: ${config.gemini.model}, API key configured)`);
  if (config.logModelInputPreview) logger.warn("LOG_MODEL_INPUT_PREVIEW=true: message previews are logged (synthetic classroom data only)");
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    logger.info(`${signal} received: shutting down (conversation history stays in MongoDB)`);
    server.close(async () => {
      await disconnectDatabase().catch(() => {});
      process.exit(0);
    });
    server.closeAllConnections?.();
  });
}
