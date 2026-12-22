import { UpstreamError } from "../core/errors.js";
import { truncate } from "../core/logger.js";
import { buildModelMessages, describeModelInput, roleOf } from "../prompts/tutorPrompt.js";

/** Text of an AIMessage (content may be a string or an array of content blocks). */
export function aiMessageText(message) {
  if (!message) return "";
  if (typeof message.content === "string") return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .filter((b) => typeof b === "string" || b?.type === "text")
      .map((b) => (typeof b === "string" ? b : b.text ?? ""))
      .join("");
  }
  return typeof message.text === "string" ? message.text : "";
}

/**
 * Calls the model with an abort signal AND a hard timer. The timer matters because
 * a provider client may ignore the signal; either way the request fails with 502
 * and nothing is stored.
 */
export async function invokeWithTimeout(llm, messages, timeoutMs) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`model call timed out after ${timeoutMs} ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([llm.invoke(messages, { signal: controller.signal }), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One tutor turn:
 *   1. read this conversation's stored history (copy; current prompt NOT in it)
 *   2. assemble [system, ...history, current user] and log the role sequence
 *   3. llm.invoke(messages)          -> failure / empty answer = 502, nothing stored
 *   4. store the user + assistant pair, then return the answer
 */
export function createTutorService({ llm, memory, logger, timeoutMs = 30000, logInputPreview = false }) {
  const logModelInput = (conversationId, messages, historyLength) => {
    const { count, roles } = describeModelInput(messages);
    logger.info(
      `[llm] input mode=${memory.mode} conversation=${conversationId} messages=${count} history=${historyLength} roles=${roles.join(",")}`
    );
    if (!logInputPreview) return;
    // Synthetic classroom data only: a short preview of each message, never the system prompt text.
    messages.forEach((m, i) => {
      const role = roleOf(m);
      const preview = role === "system" ? `(tutor system prompt, ${m.content.length} chars)` : `"${truncate(m.content, 70)}"`;
      logger.info(`[llm]   #${i} ${role.padEnd(9)} ${preview}`);
    });
  };

  return {
    mode: memory.mode,

    async chat({ conversationId, prompt }) {
      const history = memory.getHistory(conversationId);
      const messages = buildModelMessages(history, prompt);
      logModelInput(conversationId, messages, history.length);

      const started = Date.now();
      let reply;
      try {
        reply = await invokeWithTimeout(llm, messages, timeoutMs);
      } catch (err) {
        logger.warn(`[memory] turn NOT stored (provider failure) conversation=${conversationId} history=${history.length} unchanged`);
        throw new UpstreamError("LangChain llm.invoke failed", { cause: err });
      }

      const response = aiMessageText(reply).trim();
      if (!response) {
        logger.warn(`[memory] turn NOT stored (empty model answer) conversation=${conversationId} history=${history.length} unchanged`);
        throw new UpstreamError("model returned an empty response");
      }
      logger.info(`[llm] output conversation=${conversationId} chars=${response.length} ms=${Date.now() - started}`);

      memory.appendTurn(conversationId, prompt, response);
      if (memory.mode === "stateless") {
        logger.info(`[memory] mode=stateless: turn discarded, nothing stored for conversation=${conversationId}`);
        return response;
      }
      const after = memory.getHistory(conversationId).length;
      const stats = memory.stats();
      logger.info(
        `[memory] stored turn mode=${memory.mode} conversation=${conversationId} history=${history.length}->${after} (store: conversations=${stats.conversations} messages=${stats.messages})`
      );
      return response;
    },

    clear(conversationId) {
      const { removedMessages } = memory.clear(conversationId);
      const stats = memory.stats();
      logger.info(
        `[memory] cleared mode=${memory.mode} conversation=${conversationId} removedMessages=${removedMessages} (store: conversations=${stats.conversations} messages=${stats.messages})`
      );
    },
  };
}
