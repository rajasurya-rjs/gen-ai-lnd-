import { runAgent } from "../agent/runAgent.js";
import { findUntracedAmounts } from "./amountTrace.js";

export function createExpenseService({ agent, logger, timeoutMs }) {
  return {
    async chat({ prompt, allowExpenseChanges = false }) {
      const { text, toolResults } = await runAgent({
        agent,
        prompt,
        logger,
        timeoutMs,
        recursionLimit: 20,
        configurable: { allowExpenseChanges },
      });
      const untraced = findUntracedAmounts(text, toolResults.map((r) => r.content), prompt);
      if (untraced.length) {
        logger.warn(`[grounding] answer mentions amounts not found in any tool result: ${untraced.join(", ")}`);
      } else {
        logger.info("[grounding] every INR amount in the answer is traceable to a tool result");
      }
      return text;
    },
  };
}
