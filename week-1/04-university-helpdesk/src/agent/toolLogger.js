import { truncate } from "../core/logger.js";
import { messageText } from "./finalText.js";

/**
 * LangChain callback handler that prints every real tool execution:
 *   [tool:start] name args={...}
 *   [tool:end]   name -> result summary (ms)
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
      logger.info(`[tool:end]   ${run.name} -> ${truncate(text, 260)} (${Date.now() - run.started} ms)`);
    },
    handleToolError(err, runId) {
      const run = runs.get(runId) ?? { name: "unknown_tool" };
      runs.delete(runId);
      logger.warn(`[tool:error] ${run.name} -> ${truncate(err?.message ?? err, 200)}`);
    },
  };
}
