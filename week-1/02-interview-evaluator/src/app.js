import express from "express";
import { createRequestLogger } from "./middleware/requestLogger.js";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { createEvaluationService } from "./services/evaluationService.js";
import { createEvaluationController } from "./controllers/evaluationController.js";
import { createEvaluationRouter } from "./routes/evaluationRoutes.js";

/** Builds the Express app from injected dependencies (`llm` is any object with `invoke`). */
export function createApp({ llm, logger, timeoutMs = 30000 }) {
  const evaluationService = createEvaluationService({ llm, logger, timeoutMs });
  const evaluationController = createEvaluationController({ evaluationService });

  const app = express();
  app.disable("x-powered-by");
  app.use(createRequestLogger(logger));
  app.use(express.json({ limit: "32kb" }));

  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.use(createEvaluationRouter({ evaluationController }));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
