import { runAgent } from "../agent/runAgent.js";

export function createHelpdeskService({ agent, logger, timeoutMs }) {
  return {
    async chat(prompt) {
      const { text } = await runAgent({ agent, prompt, logger, timeoutMs, recursionLimit: 16 });
      return text;
    },
  };
}
