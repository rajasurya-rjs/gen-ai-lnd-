import { Router } from "express";

export function createExpenseRouter({ expenseController }) {
  const router = Router();
  router.post("/expenses/chat", expenseController.chat);
  return router;
}
