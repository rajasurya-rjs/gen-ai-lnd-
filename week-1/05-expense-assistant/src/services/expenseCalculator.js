/**
 * Deterministic business logic. Every number the assistant reports is computed
 * here with plain JavaScript (filter/reduce), never by the language model.
 */
import { CURRENCY } from "../data/expenses.js";

const inr = (n) => `${CURRENCY} ${n.toLocaleString("en-IN")}`;
const percent = (part, whole) => (whole === 0 ? 0 : Math.round((part / whole) * 1000) / 10);
const sum = (expenses) => expenses.reduce((total, e) => total + e.amount, 0);

/** "Foods " -> "food", "utility" -> "utility" (compared in singular form). */
function singular(word) {
  const w = word.trim().toLowerCase().replace(/\s+/g, " ");
  if (w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

export const knownCategories = (expenses) => [...new Set(expenses.map((e) => e.category))];

export function getTotalExpenses(expenses) {
  const total = sum(expenses);
  return { currency: CURRENCY, totalSpent: total, formatted: inr(total), expenseCount: expenses.length };
}

export function getCategoryExpenses(expenses, category) {
  const wanted = singular(String(category ?? ""));
  const match = knownCategories(expenses).find((c) => singular(c) === wanted);
  if (!wanted || !match) {
    return {
      found: false,
      category,
      message: `No expenses are recorded in the category "${category}".`,
      knownCategories: knownCategories(expenses),
    };
  }
  const rows = expenses.filter((e) => e.category === match);
  const total = sum(rows);
  return {
    found: true,
    category: match,
    currency: CURRENCY,
    total,
    formatted: inr(total),
    entries: rows.length,
    shareOfTotalPercent: percent(total, sum(expenses)),
  };
}

export function getExpenseBreakdown(expenses) {
  const totals = new Map();
  for (const e of expenses) {
    const row = totals.get(e.category) ?? { category: e.category, total: 0, entries: 0 };
    row.total += e.amount; // accumulate amounts, not record counts
    row.entries += 1;
    totals.set(e.category, row);
  }
  const grandTotal = sum(expenses);
  const categories = [...totals.values()]
    .map((r) => ({ ...r, formatted: inr(r.total), sharePercent: percent(r.total, grandTotal) }))
    .sort((a, b) => b.total - a.total || a.category.localeCompare(b.category));
  const top = categories[0]?.total ?? 0;
  return {
    currency: CURRENCY,
    totalSpent: grandTotal,
    categories,
    highestCategories: categories.filter((c) => c.total === top).map((c) => c.category),
  };
}

/**
 * Budget, total and remaining balance. With `proposedAmount` it also answers
 * "can I spend X more?" deterministically.
 */
export function getBudgetStatus(expenses, monthlyBudget, proposedAmount) {
  const totalSpent = sum(expenses);
  const remaining = monthlyBudget - totalSpent;
  const status = {
    currency: CURRENCY,
    monthlyBudget,
    totalSpent,
    remaining,
    formatted: { monthlyBudget: inr(monthlyBudget), totalSpent: inr(totalSpent), remaining: inr(remaining) },
    percentUsed: percent(totalSpent, monthlyBudget),
    overBudget: remaining < 0,
  };
  if (proposedAmount === undefined) return status;

  const after = remaining - proposedAmount;
  return {
    ...status,
    proposedAmount,
    remainingAfterProposed: after,
    withinBudget: after >= 0,
    exceedsBudgetBy: after < 0 ? -after : 0,
    formattedProposal: {
      proposedAmount: inr(proposedAmount),
      remainingAfterProposed: inr(after),
      exceedsBudgetBy: inr(after < 0 ? -after : 0),
    },
  };
}
