import { parseOrThrow } from "../core/validation.js";
import { chatSchema } from "../schemas/aiPlanSchemas.js";

export function createChatController({ chatService }) {
  return {
    // POST /api/ai/chat { prompt } -> { response }
    async chat(req, res) {
      const { prompt } = parseOrThrow(chatSchema, req.body);
      res.json({ response: await chatService.reply(prompt) });
    },
  };
}
