import { Router } from "express";

export function createCareerRouter({ careerController }) {
  const router = Router();
  router.post("/career/analyze", careerController.analyze);
  return router;
}
