import { runAgent } from "../agent/runAgent.js";
import { collectSearchEvidence, removeUnverifiedLinks, removeUnverifiedDomainCitations } from "../agent/searchEvidence.js";
import { buildCareerUserMessage } from "../prompts/careerPrompt.js";

export const SEARCH_FAILURE_NOTICE =
  "Note: live job-market search was unavailable for this request, so the market requirements below are general guidance and are NOT backed by retrieved sources.";

/**
 * Runs the research agent, then applies deterministic grounding rules:
 * - links that Tavily did not return are removed, and so are cited domains
 *   that do not belong to any retrieved URL;
 * - if no search succeeded, a disclosure is prepended;
 * - if searches succeeded but the answer cites none of the retrieved URLs, the
 *   retrieved URLs are appended so the student can check the evidence.
 */
export function createCareerService({ agent, logger, timeoutMs }) {
  return {
    async analyze(profile) {
      const { text, toolResults } = await runAgent({
        agent,
        prompt: buildCareerUserMessage(profile),
        logger,
        timeoutMs,
        recursionLimit: 20,
      });

      const evidence = collectSearchEvidence(toolResults);
      logger.info(`[search] ${evidence.searches} search(es): ${evidence.successful} ok, ${evidence.failed} failed, ${evidence.urls.length} unique URL(s) retrieved`);
      if (evidence.urls.length) logger.info(`[search] retrieved URLs: ${evidence.urls.join(" , ")}`);
      for (const err of evidence.errors) logger.warn(`[search] failure: ${err}`);

      const links = removeUnverifiedLinks(text, evidence.urls);
      const { text: cleaned, removed: removedDomains } = removeUnverifiedDomainCitations(links.text, evidence.urls);
      const { removed, citedCount } = links;
      if (removed.length) logger.warn(`[grounding] removed ${removed.length} link(s) not returned by search: ${removed.join(", ")}`);
      if (removedDomains.length) logger.warn(`[grounding] removed ${removedDomains.length} cited domain(s) not returned by search: ${removedDomains.join(", ")}`);

      let response = cleaned;
      if (evidence.successful === 0) {
        response = `${SEARCH_FAILURE_NOTICE}\n\n${response}`;
      } else if (citedCount === 0 && evidence.urls.length) {
        response += `\n\nSources retrieved during research:\n${evidence.urls.slice(0, 8).map((u, i) => `[${i + 1}] ${u}`).join("\n")}`;
      }
      return response;
    },
  };
}
