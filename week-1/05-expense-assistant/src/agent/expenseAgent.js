import { createAgent } from "langchain";
import { EXPENSE_SYSTEM_PROMPT } from "../prompts/expensePrompt.js";

/** One agent with all expense tools registered; the model chooses which ones to call. */
export function createExpenseAgent({ model, tools }) {
  return createAgent({ model, tools, systemPrompt: EXPENSE_SYSTEM_PROMPT });
}
