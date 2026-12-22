/**
 * Source attribution for ONLINE prices. Store prices come from the internal
 * tools; every other price figure in the answer is an external claim and must
 * (1) sit on the same line as a URL that tavily_search returned in this
 * request, and (2) appear in that search result's text. The check is
 * deterministic, so an unattributed or misattributed online price can be sent
 * back to the agent (one re-prompt) and, if it survives, disclosed to the user.
 */
import { normaliseUrl, SEARCH_TOOL_NAME } from "./searchEvidence.js";

// "INR 55,000", "Rs. 69,990", "₹56,990", "INR 1,00,000", "Rs 62k", "INR 1.2 lakh"
const PRICE = /(?:\bINR|\bRs\.?|₹)\s*([0-9][0-9,]*(?:\.[0-9]+)?)(\s*(?:k\b|lakh\b|lac\b))?/gi;
const URL_PATTERN = /https?:\/\/[^\s<>"'`)\]]+/g;
const NUMBER = /[0-9][0-9,]*(?:\.[0-9]+)?/g;

const toNumber = (digits, suffix = "") => {
  const n = Number(String(digits).replace(/,/g, ""));
  const s = suffix.trim().toLowerCase();
  if (s === "k") return Math.round(n * 1000);
  if (s === "lakh" || s === "lac") return Math.round(n * 100000);
  return n;
};

/** Every price figure in a text: `[{ raw, value }]`. */
export function extractPriceFigures(text) {
  return [...String(text).matchAll(PRICE)]
    .map((m) => ({ raw: m[0].trim(), value: toNumber(m[1], m[2]) }))
    .filter((f) => Number.isFinite(f.value) && f.value >= 100);
}

/** All numbers written in a text (commas removed), e.g. "Rs 69,990" -> 69990. */
export function numbersIn(text) {
  return new Set([...String(text).matchAll(NUMBER)].map((m) => Number(m[0].replace(/,/g, ""))).filter(Number.isFinite));
}

const parse = (content) => {
  try {
    return JSON.parse(content);
  } catch {
    return null;
  }
};

/**
 * Store amounts = every number that came back from an internal tool in this
 * run (catalogue prices, bundle totals, budgets). A figure equal to one of
 * them is treated as a store fact, not an online claim.
 */
export function collectStoreAmounts(toolResults) {
  const amounts = new Set();
  for (const r of toolResults.filter((t) => t.name !== SEARCH_TOOL_NAME)) {
    for (const n of numbersIn(r.content)) amounts.add(n);
  }
  return amounts;
}

/** Retrieved search results by normalised URL: `Map(url -> { url, title, text })`. */
export function collectSearchSources(toolResults) {
  const sources = new Map();
  for (const r of toolResults.filter((t) => t.name === SEARCH_TOOL_NAME)) {
    const payload = parse(r.content);
    for (const item of Array.isArray(payload?.results) ? payload.results : []) {
      if (typeof item?.url !== "string") continue;
      sources.set(normaliseUrl(item.url), { url: item.url, title: item.title ?? "", text: `${item.title ?? ""}\n${item.content ?? ""}` });
    }
  }
  return sources;
}

/**
 * Checks every non-store price figure, line by line.
 * Returns `{ claims: [{ figure, line, sources, ok, reason }], problems }`
 * where `problems` are the claims that failed.
 */
export function checkOnlinePriceAttribution(text, { storeAmounts, sources }) {
  const claims = [];
  for (const line of String(text).split("\n")) {
    const figures = extractPriceFigures(line).filter((f) => !storeAmounts.has(f.value));
    if (!figures.length) continue;
    const cited = (line.match(URL_PATTERN) ?? [])
      .map((u) => sources.get(normaliseUrl(u.replace(/[.,;:!?]+$/, ""))))
      .filter(Boolean);
    for (const figure of figures) {
      const supporting = cited.filter((s) => numbersIn(s.text).has(figure.value));
      let reason = null;
      if (!cited.length) reason = "no retrieved source URL on the same line";
      else if (!supporting.length) reason = "figure not found in the cited search result";
      claims.push({ figure: figure.raw, value: figure.value, line: line.trim(), sources: supporting.map((s) => s.url), ok: !reason, reason });
    }
  }
  return { claims, problems: claims.filter((c) => !c.ok) };
}

/** Convenience wrapper over an agent run's tool results. */
export function checkRunPriceAttribution(text, toolResults) {
  return checkOnlinePriceAttribution(text, { storeAmounts: collectStoreAmounts(toolResults), sources: collectSearchSources(toolResults) });
}
