import { NotFoundError } from "../core/errors.js";
import { parseOrThrow } from "../core/validation.js";
import { conversationParamsSchema } from "../schemas/tutorSchemas.js";

/**
 * History retrieval routes: plain Express + MongoDB reads, no model invocation.
 * Classroom app: anyone who knows (or lists) an ID can read it - IDs are not ownership.
 */
export function createConversationsController({ repository }) {
  return {
    /** GET /api/conversations -> [{ id, title, updatedAt }] most recently updated first */
    async list(_req, res) {
      const conversations = await repository.listConversations();
      res.set("Cache-Control", "no-store").status(200).json(conversations);
    },

    /** GET /api/conversations/:id/messages -> { conversationId, messages: [{ role, content }] } */
    async messages(req, res) {
      const { id } = parseOrThrow(conversationParamsSchema, req.params, "Invalid conversation ID");
      const messages = await repository.getConversationMessages(id);
      if (messages === null) throw new NotFoundError("Conversation not found");
      res.set("Cache-Control", "no-store").status(200).json({ conversationId: id, messages });
    },
  };
}
