import express from "express";
import cors from "cors";
import mongoose from "mongoose";
import { createRequestLogger } from "./middleware/requestLogger.js";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { createReviewGenerator } from "./services/reviewGenerator.js";
import { createRubricService } from "./services/rubricService.js";
import { createSubmissionService } from "./services/submissionService.js";
import { createReviewService } from "./services/reviewService.js";
import { createRubricController } from "./controllers/rubricController.js";
import { createSubmissionController } from "./controllers/submissionController.js";
import { createReviewController } from "./controllers/reviewController.js";
import { createApiRouter } from "./routes/apiRoutes.js";

/**
 * Builds the Express app from injected dependencies. `llm` is any object with
 * `invoke(messages, options) -> AIMessage` (ChatGoogleGenerativeAI in
 * production, a scripted stub in tests). Mongoose must already be connected.
 */
export function createApp({ llm, logger, timeoutMs = 60000, modelName = "unknown", clientOrigin }) {
  const generator = createReviewGenerator({ llm, logger, timeoutMs, modelName });
  const rubricService = createRubricService({ logger });
  const submissionService = createSubmissionService({ logger });
  const reviewService = createReviewService({ generator, submissionService, logger });

  const app = express();
  app.disable("x-powered-by");
  app.use(createRequestLogger(logger));
  if (clientOrigin) app.use(cors({ origin: clientOrigin }));
  app.use(express.json({ limit: "64kb" }));

  app.get("/health", (_req, res) =>
    res.json({ status: "ok", db: mongoose.connection.readyState === 1 ? "connected" : "disconnected", model: modelName })
  );
  app.use(
    "/api",
    createApiRouter({
      rubricController: createRubricController({ rubricService }),
      submissionController: createSubmissionController({ submissionService, reviewService }),
      reviewController: createReviewController({ reviewService }),
    })
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
