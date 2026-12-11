import express from "express";
import { createRequestLogger } from "./middleware/requestLogger.js";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { createExpenseService } from "./services/expenseService.js";
import { createExpenseController } from "./controllers/expenseController.js";
import { createExpenseRouter } from "./routes/expenseRoutes.js";

export function createApp({ agent, logger, timeoutMs = 60000 }) {
  const expenseService = createExpenseService({ agent, logger, timeoutMs });
  const expenseController = createExpenseController({ expenseService });

  const app = express();
  app.disable("x-powered-by");
  app.use(createRequestLogger(logger));
  app.use(express.json({ limit: "16kb" }));

  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.use(createExpenseRouter({ expenseController }));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
