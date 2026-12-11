import { parseOrThrow } from "../core/validation.js";
import { supportReplyRequestSchema } from "../schemas/supportSchemas.js";

/** HTTP layer only: validate -> call service -> shape the JSON response. */
export function createSupportController({ supportService }) {
  return {
    async reply(req, res) {
      // Validation happens before any paid model call.
      const input = parseOrThrow(supportReplyRequestSchema, req.body);
      const response = await supportService.draftReply(input);
      res.status(200).json({ response });
    },
  };
}
