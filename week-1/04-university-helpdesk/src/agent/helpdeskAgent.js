import { createAgent } from "langchain";
import { HELPDESK_SYSTEM_PROMPT } from "../prompts/helpdeskPrompt.js";
import { universityInformationTool } from "../tools/universityInformationTool.js";

/** Builds the agent once; the model decides when to call the tool (automatic tool selection). */
export function createHelpdeskAgent({ model, tools = [universityInformationTool] }) {
  return createAgent({ model, tools, systemPrompt: HELPDESK_SYSTEM_PROMPT });
}
