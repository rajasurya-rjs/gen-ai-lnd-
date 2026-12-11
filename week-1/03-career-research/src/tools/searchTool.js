import { TavilySearch } from "@langchain/tavily";

const domainOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

/**
 * TavilySearch that hands the model a compact, citation-friendly result:
 * title, url, domain and snippet per result. Tavily's internal result ids,
 * scores and raw page content are dropped, so the model cites real domains/URLs
 * instead of opaque ids. Errors pass through unchanged (they become a disclosure).
 */
export class CitableTavilySearch extends TavilySearch {
  /** Report runs under the tool name the model uses ("tavily_search"), not the class name. */
  invoke(input, config) {
    return super.invoke(input, { ...config, runName: config?.runName ?? this.name });
  }

  async _call(input, runManager) {
    const raw = await super._call(input, runManager);
    if (!raw || raw.error || !Array.isArray(raw.results)) return raw;
    return {
      query: raw.query ?? input.query,
      results: raw.results.map((r) => ({ title: r.title, url: r.url, domain: domainOf(r.url), content: r.content })),
    };
  }
}

/**
 * Tavily web search, created once. maxResults limits results per search (not
 * the number of searches); topic "general" suits job-market and product pages.
 * `apiWrapper` can be injected in tests to avoid real network calls.
 */
export function createSearchTool({ apiKey, maxResults = 5, apiWrapper } = {}) {
  return new CitableTavilySearch({
    maxResults,
    topic: "general",
    searchDepth: "basic",
    ...(apiWrapper ? { apiWrapper } : { tavilyApiKey: apiKey }),
  });
}
