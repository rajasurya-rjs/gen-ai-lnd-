import express from "express";
import { createRequestLogger } from "./middleware/requestLogger.js";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { createHelpdeskService } from "./services/helpdeskService.js";
import { createHelpdeskController } from "./controllers/helpdeskController.js";
import { createHelpdeskRouter } from "./routes/helpdeskRoutes.js";

/** Builds the Express app around an already-created agent (injected, so tests can use a scripted model). */
export function createApp({ agent, logger, timeoutMs = 60000 }) {
  const helpdeskService = createHelpdeskService({ agent, logger, timeoutMs });
  const helpdeskController = createHelpdeskController({ helpdeskService });

  const app = express();
  app.disable("x-powered-by");
  app.use(createRequestLogger(logger));
  app.use(express.json({ limit: "16kb" }));

  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.use(createHelpdeskRouter({ helpdeskController }));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
