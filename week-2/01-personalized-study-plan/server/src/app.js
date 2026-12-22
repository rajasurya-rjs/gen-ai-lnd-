import express from "express";
import cors from "cors";
import { createRequestLogger } from "./middleware/requestLogger.js";
import { createErrorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { createPlannerService } from "./services/planner.service.js";
import { createAiPlanService } from "./services/aiPlan.service.js";
import { createChatService } from "./services/chat.service.js";
import { createGoalsController } from "./controllers/goals.js";
import { createPlansController } from "./controllers/plans.js";
import { createAiPlanController } from "./controllers/aiPlans.js";
import { createChatController } from "./controllers/chat.js";
import { createGoalsRouter, createPlansRouter, createAiRouter } from "./routes/index.js";

/**
 * Builds the Express app from injected dependencies. It does not connect to
 * MongoDB or read env vars: server.js does that, tests use an in-memory MongoDB.
 *
 * @param {object} deps
 * @param {{ invoke: Function }} deps.llm  the one shared LangChain chat model (or a test stub)
 * @param {object} deps.logger
 * @param {number} [deps.timeoutMs] abort signal for each llm.invoke
 * @param {() => Date} [deps.now] clock used for the UTC calendar-day rules (tests pin it)
 * @param {string} [deps.clientOrigin] CORS origin of the React dev server
 */
export function createApp({ llm, logger, timeoutMs = 90000, now = () => new Date(), clientOrigin = "http://localhost:5201" }) {
  if (!llm || typeof llm.invoke !== "function") throw new TypeError("createApp requires an llm with invoke()");

  const planner = createPlannerService({ llm, logger, timeoutMs });
  const aiPlanService = createAiPlanService({ planner, logger, now });
  const chatService = createChatService({ llm, logger, timeoutMs });

  const app = express();
  app.disable("x-powered-by");
  app.use(createRequestLogger(logger));
  app.use(cors({ origin: clientOrigin }));
  // 50,000-character drafts can be > 100 KB in UTF-8, so allow some headroom.
  app.use(express.json({ limit: "256kb" }));

  app.get("/", (_req, res) => res.json({ message: "StudyPilot API is running" }));
  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.use("/api/goals", createGoalsRouter({ goals: createGoalsController({ logger }) }));
  app.use(
    "/api/plans",
    createPlansRouter({ plans: createPlansController({ logger }), aiPlans: createAiPlanController({ aiPlanService }) }),
  );
  app.use("/api/ai", createAiRouter({ chat: createChatController({ chatService }) }));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
