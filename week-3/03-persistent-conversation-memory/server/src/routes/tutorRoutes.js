import { Router } from "express";

export function createTutorRouter({ tutorController, conversationsController }) {
  const router = Router();
  router.post("/api/tutor/chat", tutorController.chat);
  router.delete("/api/tutor/conversations/:id", tutorController.clear);
  router.get("/api/conversations", conversationsController.list);
  router.get("/api/conversations/:id/messages", conversationsController.messages);
  return router;
}
