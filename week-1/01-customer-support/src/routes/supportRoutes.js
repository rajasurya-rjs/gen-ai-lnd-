import { Router } from "express";

export function createSupportRouter({ supportController }) {
  const router = Router();
  router.post("/support/reply", supportController.reply);
  return router;
}
