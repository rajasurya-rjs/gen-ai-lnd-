import { Router } from "express";

export function createEvaluationRouter({ evaluationController }) {
  const router = Router();
  router.post("/interview/evaluate", evaluationController.evaluate);
  return router;
}
