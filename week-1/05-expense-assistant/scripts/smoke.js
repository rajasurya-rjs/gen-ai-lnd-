// Prints every tool's direct output (no AI), then asks the live agent one question.
import "dotenv/config";
import { loadConfig } from "../src/config.js";
import { createLogger } from "../src/core/logger.js";
import { createChatModel } from "../src/llm/chatModel.js";
import { createExpenseStore } from "../src/data/expenseStore.js";
import { createExpenseTools } from "../src/tools/expenseTools.js";
import { createExpenseAgent } from "../src/agent/expenseAgent.js";
import { runAgent } from "../src/agent/runAgent.js";

const logger = createLogger();
try {
  const tools = createExpenseTools(createExpenseStore());
  const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
  console.log("get_total_expenses ->", await byName.get_total_expenses.invoke({}));
  console.log("get_category_expenses(food) ->", await byName.get_category_expenses.invoke({ category: "food" }));
  console.log("get_budget_status(8000) ->", await byName.get_budget_status.invoke({ proposedAmount: 8000 }));
  const config = loadConfig();
  const agent = createExpenseAgent({ model: createChatModel(config.gemini), tools });
  const { text } = await runAgent({ agent, prompt: "How much have I spent in total?", logger, timeoutMs: config.gemini.timeoutMs });
  console.log("Agent answer:", text);
} catch (err) {
  console.error("Smoke test failed:", err.message);
  process.exitCode = 1;
}
