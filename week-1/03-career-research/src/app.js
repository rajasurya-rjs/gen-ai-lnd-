import express from "express";
import { createRequestLogger } from "./middleware/requestLogger.js";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { createCareerService } from "./services/careerService.js";
import { createCareerController } from "./controllers/careerController.js";
import { createCareerRouter } from "./routes/careerRoutes.js";

export function createApp({ agent, logger, timeoutMs = 120000 }) {
  const careerService = createCareerService({ agent, logger, timeoutMs });
  const careerController = createCareerController({ careerService });

  const app = express();
  app.disable("x-powered-by");
  app.use(createRequestLogger(logger));
  app.use(express.json({ limit: "16kb" }));

  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.use(createCareerRouter({ careerController }));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
