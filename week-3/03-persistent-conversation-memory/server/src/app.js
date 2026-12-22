import express from "express";
import mongoose from "mongoose";
import { createRequestLogger } from "./middleware/requestLogger.js";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { createConversationRepository } from "./repositories/conversationRepository.js";
import { createTutorService } from "./services/tutorService.js";
import { createTutorController } from "./controllers/tutorController.js";
import { createConversationsController } from "./controllers/conversationsController.js";
import { createTutorRouter } from "./routes/tutorRoutes.js";

const DB_STATES = ["disconnected", "connected", "connecting", "disconnecting"];

/**
 * Builds the Express app from injected dependencies.
 * - `llm`: any object with `invoke(messages, options)` (ChatGoogleGenerativeAI or a test stub)
 * - `repository`: conversation storage; defaults to the MongoDB repository on the default
 *   mongoose connection (tests can inject a failing one). Unlike Assignment 01, a new app
 *   instance does NOT start empty: history lives in MongoDB, not in the process.
 */
export function createApp({ llm, logger, repository, timeoutMs = 30000, logInputPreview = false }) {
  const repo = repository ?? createConversationRepository({ logger });
  const tutorService = createTutorService({ llm, repository: repo, logger, timeoutMs, logInputPreview });
  const tutorController = createTutorController({ tutorService });
  const conversationsController = createConversationsController({ repository: repo });

  const app = express();
  app.disable("x-powered-by");
  app.use(createRequestLogger(logger));
  app.use(express.json({ limit: "32kb" }));

  app.get("/health", (_req, res) => res.json({ status: "ok", database: DB_STATES[mongoose.connection.readyState] ?? "unknown" }));
  app.use(createTutorRouter({ tutorController, conversationsController }));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
