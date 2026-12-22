import { parseOrThrow } from "../core/validation.js";
import { chatRequestSchema, conversationParamsSchema } from "../schemas/tutorSchemas.js";

export function createTutorController({ tutorService }) {
  return {
    /** POST /api/tutor/chat  { conversationId, prompt } -> 200 { conversationId, response } */
    async chat(req, res) {
      const { conversationId, prompt } = parseOrThrow(chatRequestSchema, req.body);
      const response = await tutorService.chat({ conversationId, prompt });
      res.status(200).json({ conversationId, response });
    },

    /** DELETE /api/tutor/conversations/:id -> 204 (idempotent; unknown IDs are fine) */
    async clear(req, res) {
      const { id } = parseOrThrow(conversationParamsSchema, req.params, "Invalid conversation ID");
      tutorService.clear(id);
      res.status(204).end();
    },
  };
}
