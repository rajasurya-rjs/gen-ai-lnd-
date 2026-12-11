import express from "express";
import { createRequestLogger } from "./middleware/requestLogger.js";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { createSupportService } from "./services/supportService.js";
import { createSupportController } from "./controllers/supportController.js";
import { createSupportRouter } from "./routes/supportRoutes.js";

/**
 * Builds the Express app from its dependencies. No environment access and no
 * network calls happen here, so tests can build it with a stubbed generator.
 */
export function createApp({ textGenerator, logger }) {
  const supportService = createSupportService({ textGenerator, logger });
  const supportController = createSupportController({ supportService });

  const app = express();
  app.disable("x-powered-by");
  app.use(createRequestLogger(logger));
  app.use(express.json({ limit: "16kb" }));

  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.use(createSupportRouter({ supportController }));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
