import express from "express";
import { createRequestLogger } from "./middleware/requestLogger.js";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { createShoppingService } from "./services/shoppingService.js";
import { createShoppingController } from "./controllers/shoppingController.js";
import { createShoppingRouter } from "./routes/shoppingRoutes.js";

export function createApp({ agent, logger, timeoutMs = 120000 }) {
  const shoppingService = createShoppingService({ agent, logger, timeoutMs });
  const shoppingController = createShoppingController({ shoppingService });

  const app = express();
  app.disable("x-powered-by");
  app.use(createRequestLogger(logger));
  app.use(express.json({ limit: "16kb" }));

  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.use(createShoppingRouter({ shoppingController }));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
