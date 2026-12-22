import { Router } from "express";

export function createTutorRouter({ tutorController }) {
  const router = Router();
  router.post("/api/tutor/chat", tutorController.chat);
  router.delete("/api/tutor/conversations/:id", tutorController.clear);
  return router;
}
