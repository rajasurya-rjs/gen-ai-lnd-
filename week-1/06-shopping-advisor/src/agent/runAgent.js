import { UpstreamError } from "../core/errors.js";
import { truncate } from "../core/logger.js";
import { createToolLogger } from "./toolLogger.js";
import { extractFinalText, listToolCalls, listToolResults } from "./finalText.js";

/**
 * Runs one agent turn for a single user prompt and returns only the final text.
 * - Every tool execution is logged through the callback handler.
 * - `recursionLimit` and the abort signal are hard limits enforced in code
 *   (a system prompt cannot enforce them).
 * - Any failure or an empty final answer becomes an UpstreamError (HTTP 502).
 */
export async function runAgent({ agent, prompt, messages: history, logger, timeoutMs, recursionLimit = 16, configurable }) {
  let result;
  try {
    result = await agent.invoke(
      // `history` continues an earlier run (its messages plus a follow-up); otherwise a fresh user turn.
      { messages: history ?? [{ role: "user", content: prompt }] },
      {
        callbacks: [createToolLogger(logger)],
        recursionLimit,
        signal: AbortSignal.timeout(timeoutMs),
        ...(configurable ? { configurable } : {}),
      }
    );
  } catch (err) {
    throw new UpstreamError("agent invocation failed", { cause: err });
  }

  const messages = result?.messages ?? [];
  const toolCalls = listToolCalls(messages);
  const toolResults = listToolResults(messages);

  // Calls rejected by a tool's zod schema never start, so the callback above
  // does not see them; log them here so the trace stays complete.
  for (const r of toolResults.filter((t) => t.status === "error")) {
    logger.warn(`[tool:rejected] ${r.name} -> ${truncate(r.content, 200)}`);
  }
  logger.info(
    `[agent] finished: ${toolCalls.length} tool call(s)` +
      (toolCalls.length ? ` [${toolCalls.map((c) => c.name).join(", ")}]` : " (answered directly)")
  );

  const text = extractFinalText(messages);
  if (!text) throw new UpstreamError("agent returned an empty final answer");
  return { text, messages, toolCalls, toolResults };
}
