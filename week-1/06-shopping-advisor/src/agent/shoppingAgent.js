import { createAgent } from "langchain";
import { SHOPPING_SYSTEM_PROMPT } from "../prompts/shoppingPrompt.js";
import { storeTools } from "../tools/storeTools.js";

/** One agent with the internal store tools and external Tavily search registered together. */
export function createShoppingAgent({ model, searchTool, tools = storeTools }) {
  return createAgent({ model, tools: [...tools, searchTool], systemPrompt: SHOPPING_SYSTEM_PROMPT });
}
