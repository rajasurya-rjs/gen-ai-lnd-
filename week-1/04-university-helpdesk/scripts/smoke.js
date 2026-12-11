// Checks the tool on its own (no AI), then one live agent question.
import "dotenv/config";
import { loadConfig } from "../src/config.js";
import { createLogger } from "../src/core/logger.js";
import { createChatModel } from "../src/llm/chatModel.js";
import { createHelpdeskAgent } from "../src/agent/helpdeskAgent.js";
import { universityInformationTool } from "../src/tools/universityInformationTool.js";
import { runAgent } from "../src/agent/runAgent.js";

const logger = createLogger();
try {
  console.log("tool.invoke({topic:'library'}) ->", await universityInformationTool.invoke({ topic: "library" }));
  console.log("tool.invoke({topic:'hostel wifi'}) ->", await universityInformationTool.invoke({ topic: "hostel wifi" }));
  try {
    await universityInformationTool.invoke({ topic: 42 });
  } catch (err) {
    console.log("tool.invoke({topic:42}) -> rejected by zod:", err.message.split("\n")[0]);
  }
  const config = loadConfig();
  const agent = createHelpdeskAgent({ model: createChatModel(config.gemini) });
  const { text } = await runAgent({ agent, prompt: "When does the library close?", logger, timeoutMs: config.gemini.timeoutMs });
  console.log("Agent answer:", text);
} catch (err) {
  console.error("Smoke test failed:", err.message);
  process.exitCode = 1;
}
