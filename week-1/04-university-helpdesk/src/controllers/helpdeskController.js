import { parseOrThrow } from "../core/validation.js";
import { chatRequestSchema } from "../schemas/helpdeskSchemas.js";

export function createHelpdeskController({ helpdeskService }) {
  return {
    async chat(req, res) {
      const { prompt } = parseOrThrow(chatRequestSchema, req.body);
      const response = await helpdeskService.chat(prompt);
      res.status(200).json({ response });
    },
  };
}
