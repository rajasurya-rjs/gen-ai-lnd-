import { TavilySearch, TavilySearchAPIWrapper } from "@langchain/tavily";

const domainOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

/**
 * Same HTTP call as `TavilySearchAPIWrapper.rawResults`, but without the
 * library's `console.log(response)` on a non-2xx status (it dumps the whole
 * fetch Response object into the server log). The error message keeps the
 * library's format ("Error 401: <detail>") so the agent and the logs still see
 * a concise reason. The API key is only sent in the Authorization header.
 */
export class QuietTavilySearchAPIWrapper extends TavilySearchAPIWrapper {
  async rawResults(params) {
    const response = await fetch(`${this.apiBaseUrl}/search`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.tavilyApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...this.convertCamelToSnakeCase(params), client_source: "langchain-js" }),
    });
    if (!response.ok) {
      let detail = response.statusText || "Unknown error";
      try {
        const body = await response.json();
        detail = body?.detail?.error ?? body?.detail ?? body?.error ?? detail;
      } catch {
        // non-JSON error body: keep the status text
      }
      throw new Error(`Error ${response.status}: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
    }
    return response.json();
  }
}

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
 * `apiWrapper` can be injected in tests to avoid real network calls; otherwise
 * the quiet wrapper above is used.
 */
export function createSearchTool({ apiKey, maxResults = 5, apiWrapper } = {}) {
  return new CitableTavilySearch({
    maxResults,
    topic: "general",
    searchDepth: "basic",
    apiWrapper: apiWrapper ?? new QuietTavilySearchAPIWrapper({ tavilyApiKey: apiKey }),
  });
}
