/**
 * Grounding helpers for web search results. The agent may only cite links
 * that the Tavily tool actually returned during this request; anything else is
 * treated as fabricated and removed before the answer leaves the server.
 */
export const SEARCH_TOOL_NAME = "tavily_search";

const URL_PATTERN = /https?:\/\/[^\s<>"'`)\]]+/g;
const MARKDOWN_LINK = /\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g;

/** Comparable form of a URL: no trailing punctuation or slash, lower-case host. */
export function normaliseUrl(raw) {
  const trimmed = String(raw).replace(/[.,;:!?]+$/, "");
  try {
    const url = new URL(trimmed);
    url.hash = "";
    return `${url.protocol}//${url.host.toLowerCase()}${url.pathname.replace(/\/+$/, "")}${url.search}`;
  } catch {
    return trimmed.replace(/\/+$/, "");
  }
}

/** Summarises every search the agent ran: how many, how many failed, which URLs came back. */
export function collectSearchEvidence(toolResults, toolName = SEARCH_TOOL_NAME) {
  const evidence = { searches: 0, successful: 0, failed: 0, errors: [], urls: [] };
  const seen = new Set();
  for (const result of toolResults.filter((r) => r.name === toolName)) {
    evidence.searches += 1;
    let payload;
    try {
      payload = JSON.parse(result.content);
    } catch {
      payload = null;
    }
    const results = Array.isArray(payload?.results) ? payload.results : [];
    if (result.status === "error" || payload?.error || results.length === 0) {
      evidence.failed += 1;
      evidence.errors.push(String(payload?.error ?? result.content).slice(0, 160));
      continue;
    }
    evidence.successful += 1;
    for (const r of results) {
      if (typeof r?.url !== "string") continue;
      const key = normaliseUrl(r.url);
      if (!seen.has(key)) {
        seen.add(key);
        evidence.urls.push(r.url);
      }
    }
  }
  return evidence;
}

/**
 * Removes links that were not retrieved. Markdown links keep their label.
 * Returns the cleaned text, the removed links and the retrieved links that
 * the text does cite.
 */
export function removeUnverifiedLinks(text, retrievedUrls) {
  const allowed = new Set(retrievedUrls.map(normaliseUrl));
  const removed = [];
  const cited = new Set();
  const check = (url) => {
    const ok = allowed.has(normaliseUrl(url));
    if (ok) cited.add(normaliseUrl(url));
    else removed.push(url);
    return ok;
  };

  let cleaned = String(text).replace(MARKDOWN_LINK, (whole, label, url) =>
    check(url) ? whole : `${label} (unverified link removed)`
  );
  // Plain URLs (skip ones inside markdown links we already kept).
  cleaned = cleaned.replace(URL_PATTERN, (url, offset, full) => {
    if (full.slice(Math.max(0, offset - 2), offset) === "](") return url;
    const bare = url.replace(/[.,;:!?]+$/, "");
    const tail = url.slice(bare.length);
    return check(bare) ? url : `[unverified link removed]${tail}`;
  });
  return { text: cleaned, removed, citedCount: cited.size };
}

// "(glassdoor.co.in, indeed.com)" at the end of a line/bullet = a domain citation group.
const DOMAIN = String.raw`(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}`;
const CITATION_GROUP = new RegExp(String.raw`\s*\((${DOMAIN}(?:\s*,\s*${DOMAIN})*)\)(?=[.;]?\s*$)`, "gim");
const CODE_SUFFIXES = new Set(["js", "ts", "jsx", "tsx", "py", "net"]); // Node.js, ASP.NET ... are not domains

const hostOf = (url) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};

/**
 * Drops cited domains that do not belong to any retrieved URL, so the answer
 * cannot point at sources that were never consulted (e.g. after a failed search).
 */
export function removeUnverifiedDomainCitations(text, retrievedUrls) {
  const hosts = retrievedUrls.map(hostOf).filter(Boolean);
  const removed = [];
  const cleaned = String(text).replace(CITATION_GROUP, (whole, group) => {
    const domains = group.split(/\s*,\s*/).map((d) => d.toLowerCase().replace(/^www\./, ""));
    if (domains.some((d) => CODE_SUFFIXES.has(d.split(".").pop()))) return whole;
    const kept = domains.filter((d) => hosts.some((h) => h === d || h.endsWith(`.${d}`) || d.endsWith(`.${h}`)));
    removed.push(...domains.filter((d) => !kept.includes(d)));
    return kept.length ? ` (${kept.join(", ")})` : "";
  });
  return { text: cleaned, removed };
}
