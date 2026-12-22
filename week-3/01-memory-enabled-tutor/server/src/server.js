import "dotenv/config";
import { loadConfig } from "./config.js";
import { createLogger } from "./core/logger.js";
import { createChatModel } from "./llm/chatModel.js";
import { withSimulatedFailures } from "./llm/faultInjection.js";
import { createApp } from "./app.js";

const logger = createLogger();

let config;
try {
  config = loadConfig();
} catch (err) {
  logger.error(err.message);
  process.exit(1);
}

// One model instance per process, reused by every request.
const llm = withSimulatedFailures(createChatModel(config.gemini), { marker: config.simulateFailureMarker, logger });
const app = createApp({
  llm,
  logger,
  memoryMode: config.memoryMode,
  timeoutMs: config.gemini.timeoutMs,
  logInputPreview: config.logModelInputPreview,
});

const server = app.listen(config.port, () => {
  logger.info(
    `Memory-enabled tutor listening on http://localhost:${config.port} (MEMORY_MODE=${config.memoryMode}, model: ${config.gemini.model}, API key configured)`
  );
  if (config.memoryMode === "array") {
    logger.warn("MEMORY_MODE=array is the deliberately unsafe intermediate stage: every conversation ID shares ONE history array");
  }
  if (config.simulateFailureMarker) logger.warn("SIMULATE_LLM_FAILURE_MARKER is set: prompts containing the marker fail with a simulated provider error");
  if (config.logModelInputPreview) logger.warn("LOG_MODEL_INPUT_PREVIEW=true: message previews are logged (synthetic classroom data only)");
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    logger.info(`${signal} received: shutting down; in-memory conversation history is discarded`);
    server.close(() => process.exit(0));
    server.closeAllConnections?.();
  });
}
