/**
 * Deterministic store logic: name lookup, filtering, stock and bundle totals.
 * The agent only explains these results; it never filters or adds prices itself.
 */
import { products as catalogue } from "../data/products.js";

const inr = (n) => `INR ${n.toLocaleString("en-IN")}`;
const tokens = (s) => normaliseName(s).split(" ").filter(Boolean);

export function normaliseName(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** "16GB" / "16 gb" -> 16; anything else (or missing) -> null. */
export function parseRamGB(ram) {
  const match = /^\s*(\d+(?:\.\d+)?)\s*gb\s*$/i.exec(String(ram ?? ""));
  return match ? Number(match[1]) : null;
}

/** Public view of a product: what tools return to the model. */
export function toView(p) {
  const view = {
    name: p.name,
    category: p.category,
    priceINR: p.price,
    price: inr(p.price),
    stock: p.stock,
    availability: p.stock > 0 ? "in stock" : "out of stock",
    purchasableNow: p.stock > 0,
  };
  if (p.ram !== undefined) view.ram = p.ram;
  return view;
}

/**
 * Resolves a product name: exact match, then a single partial match
 * ("macbook" / "MacBook Air M2"). Several partial matches -> ambiguous.
 */
export function resolveProduct(productName, data = catalogue) {
  const query = normaliseName(productName);
  if (!query) return { status: "not_found" };
  const exact = data.find((p) => normaliseName(p.name) === query);
  if (exact) return { status: "found", product: exact, matchType: "exact" };

  const q = tokens(query);
  const partial = data.filter((p) => {
    const nameTokens = tokens(p.name);
    const queryInName = q.every((t) => nameTokens.includes(t)); // "asus" -> ASUS Vivobook
    const nameInQuery = nameTokens.every((t) => q.includes(t)); // "macbook air m2" -> MacBook Air
    return queryInName || nameInQuery;
  });
  if (partial.length === 1) {
    const product = partial[0];
    const extra = q.filter((t) => !tokens(product.name).includes(t));
    return {
      status: "found",
      product,
      matchType: "partial",
      ...(extra.length && {
        note: `The catalogue lists "${product.name}" without the details "${extra.join(" ")}"; the exact variant/configuration is not specified.`,
      }),
    };
  }
  if (partial.length > 1) return { status: "ambiguous", candidates: partial.map((p) => p.name) };
  return { status: "not_found" };
}

export function searchProduct(productName, data = catalogue) {
  const r = resolveProduct(productName, data);
  if (r.status === "found") {
    return { found: true, matchType: r.matchType, product: toView(r.product), ...(r.note && { note: r.note }) };
  }
  if (r.status === "ambiguous") {
    return { found: false, ambiguous: true, message: `"${productName}" matches several products; ask which one.`, candidates: r.candidates };
  }
  return {
    found: false,
    message: `"${productName}" is not in the store catalogue.`,
    availableProducts: data.map((p) => p.name),
  };
}

export function checkStock(productName, data = catalogue) {
  const r = resolveProduct(productName, data);
  if (r.status !== "found") return searchProduct(productName, data);
  const p = r.product;
  return {
    found: true,
    name: p.name,
    stock: p.stock,
    available: p.stock > 0,
    message: p.stock > 0 ? `${p.name} is in stock (${p.stock} units).` : `${p.name} is out of stock and cannot be bought right now.`,
  };
}

const CATEGORY_ALIASES = { laptop: "laptop", laptops: "laptop", notebook: "laptop", notebooks: "laptop", accessories: "accessories", accessory: "accessories" };

export function filterProducts({ category, maxPrice, minRamGB }, data = catalogue) {
  const wanted = CATEGORY_ALIASES[normaliseName(category)] ?? normaliseName(category);
  const known = [...new Set(data.map((p) => p.category))];
  if (!known.includes(wanted)) {
    return { found: false, message: `No category "${category}" in the store.`, knownCategories: known };
  }

  let excludedWithoutRamSpec = 0;
  const matches = data
    .filter((p) => p.category === wanted)
    .filter((p) => maxPrice === undefined || p.price <= maxPrice) // inclusive budget
    .filter((p) => {
      if (minRamGB === undefined) return true;
      const ram = parseRamGB(p.ram);
      if (ram === null) {
        excludedWithoutRamSpec += 1; // e.g. accessories have no RAM field
        return false;
      }
      return ram >= minRamGB;
    })
    .sort((a, b) => a.price - b.price);

  return {
    found: true,
    criteria: { category: wanted, maxPrice: maxPrice ?? null, minRamGB: minRamGB ?? null, maxPriceIsInclusive: true },
    count: matches.length,
    products: matches.map(toView), // includes out-of-stock items, with stock metadata
    purchasableNow: matches.filter((p) => p.stock > 0).map((p) => p.name),
    outOfStock: matches.filter((p) => p.stock === 0).map((p) => p.name),
    ...(excludedWithoutRamSpec && { excludedWithoutRamSpec }),
  };
}

/** BONUS: combined price of selected products and quantities, checked against an optional budget. */
export function calculateBundle({ items, budget }, data = catalogue) {
  const errors = [];
  const lines = [];
  for (const { productName, quantity } of items) {
    const r = resolveProduct(productName, data);
    if (r.status === "ambiguous") errors.push(`"${productName}" is ambiguous: ${r.candidates.join(", ")}`);
    else if (r.status !== "found") errors.push(`"${productName}" is not in the store catalogue`);
    else {
      const p = r.product;
      lines.push({
        name: p.name,
        unitPriceINR: p.price,
        quantity,
        subtotalINR: p.price * quantity,
        stock: p.stock,
        enoughStock: p.stock >= quantity,
      });
    }
  }
  if (errors.length) return { ok: false, errors };

  const total = lines.reduce((sum, l) => sum + l.subtotalINR, 0);
  const result = {
    ok: true,
    lines,
    totalINR: total,
    total: inr(total),
    warnings: lines.filter((l) => !l.enoughStock).map((l) => (l.stock === 0 ? `${l.name} is out of stock` : `Only ${l.stock} unit(s) of ${l.name} in stock`)),
  };
  if (budget !== undefined) {
    result.budgetINR = budget;
    result.withinBudget = total <= budget;
    result.remainingINR = Math.max(budget - total, 0);
    result.overBudgetByINR = Math.max(total - budget, 0);
  }
  return result;
}
