import { starterExpenses, MONTHLY_BUDGET } from "./expenses.js";

/**
 * In-memory store. It copies the starter data, so the original array is never
 * mutated, and read-only tools only ever receive a snapshot.
 * Anything added through add() is lost when the process restarts.
 */
export function createExpenseStore({ expenses = starterExpenses, monthlyBudget = MONTHLY_BUDGET } = {}) {
  const items = expenses.map((e) => ({ ...e }));
  let nextId = items.reduce((max, e) => Math.max(max, e.id), 0) + 1;

  return {
    monthlyBudget,
    list: () => items.map((e) => ({ ...e })),
    add({ category, amount }) {
      if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
        throw new RangeError("amount must be a positive, finite number");
      }
      if (typeof category !== "string" || !category.trim()) {
        throw new RangeError("category must be a non-empty string");
      }
      const expense = Object.freeze({ id: nextId++, category: category.trim().toLowerCase(), amount });
      items.push(expense);
      return { ...expense };
    },
  };
}
