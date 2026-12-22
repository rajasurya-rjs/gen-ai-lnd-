import { runAgent } from "../agent/runAgent.js";
import { UpstreamError } from "../core/errors.js";
import { truncate } from "../core/logger.js";
import { collectSearchEvidence, removeUnverifiedLinks, removeUnverifiedDomainCitations } from "../agent/searchEvidence.js";
import { checkRunPriceAttribution } from "../agent/priceAttribution.js";
import { buildAttributionReminder } from "../prompts/shoppingPrompt.js";

export const SEARCH_FAILURE_NOTICE =
  "Note: the online price search failed for this request, so no external prices could be verified. Store prices below come from our catalogue.";

export const UNVERIFIED_PRICE_NOTE = "Note: these online price figures could not be matched to a retrieved source and should be treated as unverified:";

/**
 * Runs the agent and enforces evidence rules in code:
 * - online prices (answers that used web results): every price figure that is not a store amount must sit on a
 *   line with a URL that tavily_search returned, and appear in that result's
 *   text. If not, the agent is re-prompted once (same conversation) to rewrite
 *   the answer with one cited source per price; figures that still fail are
 *   listed in a disclosure note;
 * - only URLs (and cited domains) actually returned by tavily_search may
 *   appear in the answer; a failed search is disclosed.
 */
export function createShoppingService({ agent, logger, timeoutMs }) {
  return {
    async chat(prompt) {
      let run = await runAgent({ agent, prompt, logger, timeoutMs, recursionLimit: 24 });

      // Only answers that used web results make online claims; store-only answers are not re-checked here.
      const searched = collectSearchEvidence(run.toolResults).successful > 0;
      let attribution = searched ? checkRunPriceAttribution(run.text, run.toolResults) : { claims: [], problems: [] };
      if (attribution.problems.length) {
        logger.warn(`[grounding] ${attribution.problems.length} online price figure(s) not attributed to a retrieved source: ${attribution.problems.map((p) => `${p.figure} (${p.reason})`).join("; ")}; re-prompting once`);
        try {
          run = await runAgent({
            agent,
            messages: [...run.messages, { role: "user", content: buildAttributionReminder(attribution.problems) }],
            logger,
            timeoutMs,
            recursionLimit: 24,
          });
          attribution = checkRunPriceAttribution(run.text, run.toolResults);
        } catch (err) {
          if (!(err instanceof UpstreamError)) throw err;
          logger.warn(`[grounding] attribution follow-up failed (${err.message}${err.cause?.message ? `: ${truncate(err.cause.message, 160)}` : ""}); keeping the first answer`);
        }
      }
      if (attribution.claims.length) {
        const ok = attribution.claims.filter((c) => c.ok);
        logger.info(`[grounding] online price figures: ${attribution.claims.length} checked, ${ok.length} attributed (${ok.map((c) => `${c.figure} <- ${c.sources[0]}`).join(" ; ") || "none"})`);
      }

      const { text, toolCalls, toolResults } = run;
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
      if (attribution.problems.length) {
        logger.warn(`[grounding] still ${attribution.problems.length} unattributed online price figure(s) after the re-prompt; disclosed to the user`);
        response += `\n\n${UNVERIFIED_PRICE_NOTE} ${[...new Set(attribution.problems.map((p) => p.figure))].join(", ")}.`;
      }
      if (evidence.searches > 0 && evidence.successful === 0) {
        response = `${SEARCH_FAILURE_NOTICE}\n\n${response}`;
      } else if (evidence.successful > 0 && citedCount === 0) {
        response += `\n\nWeb sources consulted:\n${evidence.urls.slice(0, 5).map((u) => `- ${u}`).join("\n")}`;
      }
      return response;
    },
  };
}
