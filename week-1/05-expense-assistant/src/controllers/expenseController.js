import { parseOrThrow } from "../core/validation.js";
import { chatRequestSchema } from "../schemas/expenseSchemas.js";

export function createExpenseController({ expenseService }) {
  return {
    async chat(req, res) {
      const input = parseOrThrow(chatRequestSchema, req.body);
      const response = await expenseService.chat(input);
      res.status(200).json({ response });
    },
  };
}
