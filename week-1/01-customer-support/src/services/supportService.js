import { UpstreamError } from "../core/errors.js";
import { buildSystemInstruction, buildUserPrompt } from "../prompts/supportPrompt.js";

/**
 * Drafts a support reply. Depends only on a `generateText` function
 * (dependency inversion), so it does not know or care which SDK is behind it.
 */
export function createSupportService({ textGenerator, logger }) {
  const systemInstruction = buildSystemInstruction();

  return {
    async draftReply({ customerName, complaint, tone }) {
      let text;
      try {
        text = await textGenerator.generateText({
          systemInstruction,
          prompt: buildUserPrompt({ customerName, complaint, tone }),
        });
      } catch (err) {
        throw new UpstreamError("Gemini generateContent failed", { cause: err });
      }
      const reply = typeof text === "string" ? text.trim() : "";
      if (!reply) throw new UpstreamError("Gemini returned an empty reply");
      logger.info(`[support] drafted ${tone} reply (${reply.length} chars)`);
      return reply;
    },
  };
}
