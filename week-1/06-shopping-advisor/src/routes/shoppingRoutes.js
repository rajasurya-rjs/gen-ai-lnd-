import { Router } from "express";

export function createShoppingRouter({ shoppingController }) {
  const router = Router();
  router.post("/shopping/chat", shoppingController.chat);
  return router;
}
