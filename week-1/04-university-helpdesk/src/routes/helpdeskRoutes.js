import { Router } from "express";

export function createHelpdeskRouter({ helpdeskController }) {
  const router = Router();
  router.post("/helpdesk/chat", helpdeskController.chat);
  return router;
}
