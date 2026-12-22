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
 * One tutor turn, now backed by MongoDB:
 *   1. await the stored history of THIS conversation (lean, projected to role/content;
 *      the current prompt is not in it)                   -> DB failure = 500, no model call
 *   2. assemble [system, ...history, current user] and log the role sequence
 *   3. llm.invoke(messages)                                -> failure / empty answer = 502, nothing written
 *   4. await the upsert + insert of the user/assistant pair -> DB failure = 500 (no false success)
 *   5. return the answer
 */
export function createTutorService({ llm, repository, logger, timeoutMs = 30000, logInputPreview = false }) {
  const logModelInput = (conversationId, messages, historyLength) => {
    const { count, roles } = describeModelInput(messages);
    logger.info(
      `[llm] input store=mongodb conversation=${conversationId} messages=${count} history=${historyLength} roles=${roles.join(",")}`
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
    async chat({ conversationId, prompt }) {
      const history = await repository.getHistory(conversationId);
      const messages = buildModelMessages(history, prompt);
      logModelInput(conversationId, messages, history.length);

      const started = Date.now();
      let reply;
      try {
        reply = await invokeWithTimeout(llm, messages, timeoutMs);
      } catch (err) {
        logger.warn(`[db] turn NOT written (provider failure) conversation=${conversationId} history=${history.length} unchanged`);
        throw new UpstreamError("LangChain llm.invoke failed", { cause: err });
      }

      const response = aiMessageText(reply).trim();
      if (!response) {
        logger.warn(`[db] turn NOT written (empty model answer) conversation=${conversationId} history=${history.length} unchanged`);
        throw new UpstreamError("model returned an empty response");
      }
      logger.info(`[llm] output conversation=${conversationId} chars=${response.length} ms=${Date.now() - started}`);

      try {
        await repository.saveTurn(conversationId, prompt, response);
      } catch (err) {
        logger.error(`[db] turn NOT confirmed (database failure after a successful model answer) conversation=${conversationId}; answering 500`);
        throw err;
      }
      return response;
    },

    async clear(conversationId) {
      return repository.deleteConversation(conversationId);
    },
  };
}
