import { runAgent } from "../agent/runAgent.js";
import { UpstreamError } from "../core/errors.js";
import { truncate } from "../core/logger.js";
import { collectSearchEvidence, missingCitedSources, removeUnverifiedLinks, removeUnverifiedDomainCitations, SEARCH_TOOL_NAME } from "../agent/searchEvidence.js";
import { buildCareerUserMessage, buildMoreResearchMessage, MIN_SEARCHES } from "../prompts/careerPrompt.js";

export const SEARCH_FAILURE_NOTICE =
  "Note: live job-market search was unavailable for this request, so the market requirements below are general guidance and are NOT backed by retrieved sources.";

/** Distinct search queries the agent actually requested (case and spacing ignored). */
export function distinctSearchQueries(toolCalls) {
  const seen = new Map();
  for (const call of toolCalls.filter((c) => c.name === SEARCH_TOOL_NAME)) {
    const query = String(call.args?.query ?? "").trim();
    const key = query.toLowerCase().replace(/\s+/g, " ");
    if (key && !seen.has(key)) seen.set(key, query);
  }
  return [...seen.values()];
}

/**
 * Runs the research agent, then applies deterministic rules:
 * - research breadth: if the agent ran fewer than MIN_SEARCHES distinct
 *   searches, the same conversation is re-prompted ONCE to run another,
 *   different search and rewrite the analysis (skills repeated across several
 *   searches are stronger evidence than one result page). If that follow-up
 *   fails or returns nothing, the first answer is kept and a warning is logged;
 * - links that Tavily did not return are removed, and so are cited domains
 *   that do not belong to any retrieved URL;
 * - if no search succeeded, a disclosure is prepended;
 * - if searches succeeded but the answer cites none of the retrieved URLs, the
 *   retrieved URLs are appended so the student can check the evidence;
 * - if a bullet cites a domain whose page is not listed, that retrieved URL is appended.
 */
export function createCareerService({ agent, logger, timeoutMs }) {
  return {
    async analyze(profile) {
      let run = await runAgent({
        agent,
        prompt: buildCareerUserMessage(profile),
        logger,
        timeoutMs,
        recursionLimit: 20,
      });

      let queries = distinctSearchQueries(run.toolCalls);
      if (queries.length < MIN_SEARCHES) {
        logger.warn(`[search] only ${queries.length} distinct search(es) (minimum ${MIN_SEARCHES}); re-prompting the agent once to research further`);
        try {
          run = await runAgent({
            agent,
            messages: [...run.messages, { role: "user", content: buildMoreResearchMessage(queries) }],
            logger,
            timeoutMs,
            recursionLimit: 20,
          });
          queries = distinctSearchQueries(run.toolCalls);
        } catch (err) {
          if (!(err instanceof UpstreamError)) throw err;
          logger.warn(`[search] follow-up research turn failed (${err.message}${err.cause?.message ? `: ${truncate(err.cause.message, 160)}` : ""}); keeping the first answer`);
        }
        if (queries.length < MIN_SEARCHES) logger.warn(`[search] still ${queries.length} distinct search(es) after the re-prompt`);
      }
      logger.info(`[search] distinct queries (${queries.length}): ${queries.map((q) => JSON.stringify(q)).join(" , ")}`);

      const { text, toolResults } = run;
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
      } else {
        // A cited domain whose page the answer forgot to list: add the retrieved URL so the citation is traceable.
        const missing = missingCitedSources(response, evidence.urls);
        if (missing.length) {
          logger.info(`[grounding] appended ${missing.length} retrieved URL(s) for cited domains missing from the Sources list: ${missing.join(" , ")}`);
          response += `\n\nAlso retrieved (cited above by domain):\n${missing.map((u) => `- ${u}`).join("\n")}`;
        }
      }
      return response;
    },
  };
}
