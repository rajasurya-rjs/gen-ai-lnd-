import { truncate } from "../core/logger.js";
import { messageText } from "./finalText.js";
import { extractPriceFigures } from "./priceAttribution.js";

/** Max characters of each Tavily result's content written to the log (price figures are listed in full). */
export const SEARCH_CONTENT_LOG_CHARS = 1500;

/**
 * Log lines for one tavily_search result: a summary line plus one line per
 * result with its url, title, every price figure in its content and the
 * content itself, so online price claims can be verified from the server log.
 */
export function describeSearchResult(text, ms) {
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = null;
  }
  if (!payload || !Array.isArray(payload.results)) return [`[tool:end]   tavily_search -> ${truncate(text, 260)} (${ms} ms)`];
  const n = payload.results.length;
  return [
    `[tool:end]   tavily_search -> query=${JSON.stringify(payload.query ?? "")} ${n} result(s) (${ms} ms)`,
    ...payload.results.map((r, i) => {
      const content = String(r.content ?? "");
      const prices = [...new Set(extractPriceFigures(content).map((f) => f.raw))];
      return `[tavily:result] ${i + 1}/${n} url=${r.url} title=${JSON.stringify(truncate(r.title ?? "", 160))} prices=${JSON.stringify(prices)} content=${JSON.stringify(truncate(content, SEARCH_CONTENT_LOG_CHARS))}`;
    }),
  ];
}

/**
 * LangChain callback handler that prints every real tool execution:
 *   [tool:start] name args={...}
 *   [tool:end]   name -> result summary (ms)
 *   [tavily:result] i/n url=... title=... prices=[...] content=...   (one line per web search result)
 * The callbacks fire from inside the agent runtime when it actually runs a tool,
 * so these lines are proof of execution, not a guess from the final text.
 */
/** Built-in tools report their class name (TavilySearch); show the tool name the model uses (tavily_search). */
const toToolName = (name) => String(name).replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

export function createToolLogger(logger) {
  const runs = new Map();
  return {
    name: "tool-execution-logger",
    handleToolStart(tool, input, runId, _parentRunId, _tags, _metadata, runName) {
      const name = toToolName(runName ?? tool?.name ?? tool?.id?.at?.(-1) ?? "unknown_tool");
      runs.set(runId, { name, started: Date.now() });
      logger.info(`[tool:start] ${name} args=${truncate(input, 200)}`);
    },
    handleToolEnd(output, runId) {
      const run = runs.get(runId) ?? { name: "unknown_tool", started: Date.now() };
      runs.delete(runId);
      const text = typeof output === "string" ? output : messageText(output) || JSON.stringify(output);
      const ms = Date.now() - run.started;
      if (run.name === "tavily_search") {
        for (const line of describeSearchResult(text, ms)) logger.info(line);
        return;
      }
      logger.info(`[tool:end]   ${run.name} -> ${truncate(text, 260)} (${ms} ms)`);
    },
    handleToolError(err, runId) {
      const run = runs.get(runId) ?? { name: "unknown_tool" };
      runs.delete(runId);
      logger.warn(`[tool:error] ${run.name} -> ${truncate(err?.message ?? err, 200)}`);
    },
  };
}
