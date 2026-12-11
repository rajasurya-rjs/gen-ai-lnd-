/**
 * Grounding check: finds INR amounts in the final answer that do not appear in
 * any tool result (or in the user's own prompt). It does not block the answer;
 * the service logs a warning so untraceable numbers are visible in the trace.
 */
const AMOUNT = /(?:INR|Rs\.?|₹)\s*([\d,]+(?:\.\d+)?)/gi;

export function findUntracedAmounts(text, toolResultTexts, prompt = "") {
  const known = new Set();
  for (const source of [...toolResultTexts, prompt]) {
    for (const m of String(source).matchAll(/\d[\d,]*(?:\.\d+)?/g)) known.add(Number(m[0].replace(/,/g, "")));
  }
  const untraced = [];
  for (const m of String(text).matchAll(AMOUNT)) {
    const value = Number(m[1].replace(/,/g, ""));
    if (!Number.isNaN(value) && !known.has(value)) untraced.push(value);
  }
  return untraced;
}
