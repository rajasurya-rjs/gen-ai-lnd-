import "dotenv/config";
import { loadConfig } from "./config.js";
import { createLogger } from "./core/logger.js";
import { createGeminiTextGenerator } from "./llm/geminiClient.js";
import { createApp } from "./app.js";

const logger = createLogger();

let config;
try {
  config = loadConfig();
} catch (err) {
  logger.error(err.message);
  process.exit(1);
}

// One reusable Gemini client for the whole process (not one per request).
const textGenerator = createGeminiTextGenerator(config.gemini);
const app = createApp({ textGenerator, logger });

const server = app.listen(config.port, () => {
  logger.info(`Customer Support Assistant listening on http://localhost:${config.port} (model: ${config.gemini.model}, API key configured)`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
