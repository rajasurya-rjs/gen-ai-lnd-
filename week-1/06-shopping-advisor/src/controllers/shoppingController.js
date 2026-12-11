import { parseOrThrow } from "../core/validation.js";
import { chatRequestSchema } from "../schemas/shoppingSchemas.js";

export function createShoppingController({ shoppingService }) {
  return {
    async chat(req, res) {
      const { prompt } = parseOrThrow(chatRequestSchema, req.body);
      const response = await shoppingService.chat(prompt);
      res.status(200).json({ response });
    },
  };
}
