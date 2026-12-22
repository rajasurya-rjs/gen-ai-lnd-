import express from "express";
import { createRequestLogger } from "./middleware/requestLogger.js";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { createMemoryForMode } from "./memory/index.js";
import { createTutorService } from "./services/tutorService.js";
import { createTutorController } from "./controllers/tutorController.js";
import { createTutorRouter } from "./routes/tutorRoutes.js";

/**
 * Builds the Express app from injected dependencies.
 * - `llm`: any object with `invoke(messages, options)` (ChatGoogleGenerativeAI or a test stub)
 * - `memoryMode`: "stateless" | "array" | "map" (ignored when `memory` is injected)
 * - `memory`: optional memory store; by default a NEW one is created per app,
 *   so a new app instance behaves like a restarted backend (empty Map).
 */
export function createApp({ llm, logger, memoryMode = "map", memory, timeoutMs = 30000, logInputPreview = false }) {
  const store = memory ?? createMemoryForMode(memoryMode, { logger });
  const tutorService = createTutorService({ llm, memory: store, logger, timeoutMs, logInputPreview });
  const tutorController = createTutorController({ tutorService });

  const app = express();
  app.disable("x-powered-by");
  app.use(createRequestLogger(logger));
  app.use(express.json({ limit: "32kb" }));

  app.get("/health", (_req, res) => res.json({ status: "ok", memoryMode: store.mode }));
  app.use(createTutorRouter({ tutorController }));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  app.locals.memory = store; // exposed for tests only; no route reads it
  return app;
}
