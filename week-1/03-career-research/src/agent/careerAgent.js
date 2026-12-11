import { createAgent } from "langchain";

/** Search-enabled agent: Gemini decides the queries, LangChain runs Tavily. */
export function createCareerAgent({ model, searchTool, systemPrompt }) {
  return createAgent({ model, tools: [searchTool], systemPrompt });
}
