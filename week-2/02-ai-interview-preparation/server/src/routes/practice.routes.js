import { Router } from "express";

export function createPracticeRouter({ practiceController }) {
  const router = Router();
  router.post("/generate", practiceController.generate);
  router.post("/review", practiceController.review);
  return router;
}
