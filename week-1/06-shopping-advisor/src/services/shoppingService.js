import { runAgent } from "../agent/runAgent.js";
import { collectSearchEvidence, removeUnverifiedLinks, removeUnverifiedDomainCitations } from "../agent/searchEvidence.js";

export const SEARCH_FAILURE_NOTICE =
  "Note: the online price search failed for this request, so no external prices could be verified. Store prices below come from our catalogue.";

/**
 * Runs the agent and enforces link integrity: only URLs (and cited domains)
 * actually returned by tavily_search may appear in the answer; a failed search
 * is disclosed.
 */
export function createShoppingService({ agent, logger, timeoutMs }) {
  return {
    async chat(prompt) {
      const { text, toolCalls, toolResults } = await runAgent({ agent, prompt, logger, timeoutMs, recursionLimit: 24 });
      const evidence = collectSearchEvidence(toolResults);
      const internal = toolCalls.filter((c) => c.name !== "tavily_search").length;
      logger.info(`[sources] internal tool calls: ${internal}, web searches: ${evidence.searches} (${evidence.successful} ok, ${evidence.failed} failed)${evidence.searches === 0 ? " - store data / direct answer only" : ""}`);
      if (evidence.urls.length) logger.info(`[search] retrieved URLs: ${evidence.urls.join(" , ")}`);
      for (const err of evidence.errors) logger.warn(`[search] failure: ${err}`);

      const links = removeUnverifiedLinks(text, evidence.urls);
      const { text: cleaned, removed: removedDomains } = removeUnverifiedDomainCitations(links.text, evidence.urls);
      const { removed, citedCount } = links;
      if (removed.length) logger.warn(`[grounding] removed ${removed.length} link(s) not returned by search: ${removed.join(", ")}`);
      if (removedDomains.length) logger.warn(`[grounding] removed ${removedDomains.length} cited domain(s) not returned by search: ${removedDomains.join(", ")}`);

      let response = cleaned;
      if (evidence.searches > 0 && evidence.successful === 0) {
        response = `${SEARCH_FAILURE_NOTICE}\n\n${response}`;
      } else if (evidence.successful > 0 && citedCount === 0) {
        response += `\n\nWeb sources consulted:\n${evidence.urls.slice(0, 5).map((u) => `- ${u}`).join("\n")}`;
      }
      return response;
    },
  };
}
