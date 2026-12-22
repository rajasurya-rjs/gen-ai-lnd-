import express from "express";
import mongoose from "mongoose";
import { createRequestLogger } from "./middleware/requestLogger.js";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { createLlmService } from "./services/llm.service.js";
import { createInterviewerService } from "./services/interviewer.service.js";
import { createEvaluatorService } from "./services/evaluator.service.js";
import { createProfilesController } from "./controllers/profiles.controller.js";
import { createPracticeController } from "./controllers/practice.controller.js";
import { createProfilesRouter } from "./routes/profiles.routes.js";
import { createPracticeRouter } from "./routes/practice.routes.js";

/**
 * Builds the Express app from injected dependencies. `llm` is anything with
 * `invoke(messages)` -> AIMessage: the real ChatGoogleGenerativeAI in server.js,
 * a scripted stub in tests. Mongoose must already be connected.
 */
export function createApp({ llm, logger, timeoutMs = 60000 }) {
  const llmService = createLlmService({ llm, logger, timeoutMs });
  const interviewerService = createInterviewerService({ llmService, logger });
  const evaluatorService = createEvaluatorService({ llmService, logger });

  const profilesController = createProfilesController({ logger });
  const practiceController = createPracticeController({ interviewerService, evaluatorService, logger });

  const app = express();
  app.disable("x-powered-by");
  app.use(createRequestLogger(logger));
  app.use(express.json({ limit: "32kb" }));

  app.get("/api/health", (_req, res) =>
    res.json({ status: "ok", database: mongoose.connection.readyState === 1 ? "connected" : "disconnected" })
  );
  app.use("/api/profiles", createProfilesRouter({ profilesController }));
  app.use("/api/practice", createPracticeRouter({ practiceController }));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
