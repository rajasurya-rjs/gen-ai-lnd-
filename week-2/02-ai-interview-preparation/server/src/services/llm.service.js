import { UpstreamError } from "../core/errors.js";

/**
 * Text of an AIMessage. `content` may be a plain string or an array of content
 * blocks (text, thinking, ...); only the text blocks are kept.
 */
export function aiMessageText(message) {
  if (!message) return "";
  if (typeof message.content === "string") return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .filter((block) => typeof block === "string" || block?.type === "text")
      .map((block) => (typeof block === "string" ? block : block.text ?? ""))
      .join("");
  }
  return typeof message.text === "string" ? message.text : "";
}

/**
 * Reusable LangChain invocation layer used by both the interviewer and the
 * evaluator services.
 *
 * - `complete({ purpose, messages })` calls `llm.invoke(messages)` with a timeout
 *   and returns ONLY the trimmed final text. Provider metadata (usage,
 *   safety ratings, finish reason, ids) never leaves this function.
 * - A thrown provider error, a timeout or an empty answer becomes an
 *   UpstreamError (HTTP 502), so callers never save an unusable result.
 * - Every call is logged as `[llm] invoke ...` / `[llm] ok ...` / `[llm] failed ...`,
 *   which is how the server log proves whether the model was called.
 */
export function createLlmService({ llm, logger, timeoutMs = 60000 }) {
  if (!llm || typeof llm.invoke !== "function") throw new TypeError("createLlmService needs an llm with invoke()");

  return {
    async complete({ purpose, messages }) {
      const started = Date.now();
      logger.info(`[llm] invoke purpose=${purpose} messages=${messages.length}`);
      let message;
      try {
        message = await llm.invoke(messages, { signal: AbortSignal.timeout(timeoutMs) });
      } catch (err) {
        logger.warn(`[llm] failed purpose=${purpose} after ${Date.now() - started} ms: ${err?.name ?? "Error"}: ${String(err?.message ?? err).slice(0, 300)}`);
        throw new UpstreamError(`model call failed (${purpose})`, { cause: err });
      }
      const text = aiMessageText(message).trim();
      if (!text) {
        logger.warn(`[llm] empty purpose=${purpose} after ${Date.now() - started} ms`);
        throw new UpstreamError(`model returned an empty response (${purpose})`);
      }
      logger.info(`[llm] ok purpose=${purpose} chars=${text.length} in ${Date.now() - started} ms`);
      return text;
    },
  };
}
