import { SystemMessage, HumanMessage } from "@langchain/core/messages";
import { UpstreamError } from "../core/errors.js";
import { STUDY_ASSISTANT_SYSTEM_PROMPT } from "../prompts/ChatSystemPrompt.js";
import { aiMessageText } from "./llm.service.js";

/**
 * Class-3 assistant: stateless single-turn chat ({ prompt } -> { response }).
 * Reuses the same injected LangChain model as the planner. No history is
 * stored (conversation memory is class-4 scope and is not part of this assignment).
 */
export function createChatService({ llm, logger, timeoutMs = 90000 }) {
  return {
    async reply(prompt) {
      const started = Date.now();
      logger.info("[llm] invoke purpose=assistant-chat messages=2");
      let message;
      try {
        message = await llm.invoke([new SystemMessage(STUDY_ASSISTANT_SYSTEM_PROMPT), new HumanMessage(prompt)], {
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        throw new UpstreamError("llm.invoke failed (assistant-chat)", {
          cause: err,
          publicMessage: "The AI assistant failed to respond. Please try again.",
        });
      }
      const text = aiMessageText(message).trim();
      logger.info(`[llm] result purpose=assistant-chat chars=${text.length} ms=${Date.now() - started}`);
      if (!text) {
        throw new UpstreamError("assistant returned an empty answer", {
          publicMessage: "The AI assistant returned an empty response. Please try again.",
        });
      }
      return text;
    },
  };
}
