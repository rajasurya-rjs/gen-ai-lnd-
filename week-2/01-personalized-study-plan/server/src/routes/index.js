import { Router } from "express";
import { isObjectIdString } from "../core/validation.js";
import { ValidationError } from "../core/errors.js";

/** 400 for malformed :id params before any query runs. */
function validateIdParam(req, _res, next, id) {
  if (!isObjectIdString(id)) return next(new ValidationError("Invalid id: must be a 24-character MongoDB ObjectId"));
  next();
}

export function createGoalsRouter({ goals }) {
  const router = Router();
  router.param("id", validateIdParam);
  router.route("/").get(goals.listGoals).post(goals.createGoal);
  router.route("/:id").patch(goals.updateGoal).delete(goals.deleteGoal);
  return router;
}

export function createPlansRouter({ plans, aiPlans }) {
  const router = Router();
  router.param("id", validateIdParam);
  // AI workflow routes first so "preview" / "confirm" are never treated as :id.
  router.post("/preview", aiPlans.preview);
  router.post("/confirm", aiPlans.confirm);
  router.post("/generate", aiPlans.generateRetired);
  router.route("/").get(plans.listPlans).post(plans.createPlan);
  router.route("/:id").get(plans.getPlan).patch(plans.updatePlan).delete(plans.deletePlan);
  return router;
}

export function createAiRouter({ chat }) {
  const router = Router();
  router.post("/chat", chat.chat);
  return router;
}
