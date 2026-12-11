import { test } from "node:test";
import assert from "node:assert/strict";
import { starterExpenses, MONTHLY_BUDGET } from "../src/data/expenses.js";
import {
  getTotalExpenses,
  getCategoryExpenses,
  getExpenseBreakdown,
  getBudgetStatus,
} from "../src/services/expenseCalculator.js";

// Reference values from the assignment brief.
const REFERENCE = { food: 2200, travel: 1800, shopping: 5500, entertainment: 2200, utilities: 1800 };

test("total = INR 13,500", () => {
  assert.deepEqual(getTotalExpenses(starterExpenses), { currency: "INR", totalSpent: 13500, formatted: "INR 13,500", expenseCount: 10 });
});

test("each category matches the reference table", () => {
  for (const [category, amount] of Object.entries(REFERENCE)) {
    const result = getCategoryExpenses(starterExpenses, category);
    assert.equal(result.found, true);
    assert.equal(result.total, amount, category);
  }
  assert.equal(getCategoryExpenses(starterExpenses, "food").entries, 3);
});

test("category names are case/space/plural tolerant", () => {
  assert.equal(getCategoryExpenses(starterExpenses, "  FOOD ").total, 2200);
  assert.equal(getCategoryExpenses(starterExpenses, "utility").category, "utilities");
  assert.equal(getCategoryExpenses(starterExpenses, "Foods").total, 2200);
});

test("unknown category (rent) is not found and lists known categories", () => {
  const result = getCategoryExpenses(starterExpenses, "rent");
  assert.equal(result.found, false);
  assert.equal(result.total, undefined);
  assert.deepEqual(result.knownCategories, ["food", "travel", "shopping", "entertainment", "utilities"]);
  assert.equal(getCategoryExpenses(starterExpenses, "").found, false);
});

test("breakdown groups by summed amount (not record count), shopping highest", () => {
  const breakdown = getExpenseBreakdown(starterExpenses);
  assert.equal(breakdown.totalSpent, 13500);
  assert.deepEqual(breakdown.highestCategories, ["shopping"]);
  assert.deepEqual(
    Object.fromEntries(breakdown.categories.map((c) => [c.category, c.total])),
    REFERENCE
  );
  assert.equal(breakdown.categories[0].sharePercent, 40.7);
  // food has the most records (3) but is not the highest by amount
  assert.equal(breakdown.categories.find((c) => c.category === "food").entries, 3);
});

test("ties for highest are all reported", () => {
  const data = [
    { id: 1, category: "a", amount: 10 },
    { id: 2, category: "b", amount: 10 },
  ];
  assert.deepEqual(getExpenseBreakdown(data).highestCategories, ["a", "b"]);
});

test("budget status: remaining INR 6,500", () => {
  const status = getBudgetStatus(starterExpenses, MONTHLY_BUDGET);
  assert.equal(status.monthlyBudget, 20000);
  assert.equal(status.totalSpent, 13500);
  assert.equal(status.remaining, 6500);
  assert.equal(status.percentUsed, 67.5);
  assert.equal(status.overBudget, false);
  assert.equal(status.proposedAmount, undefined);
});

test("proposed INR 8,000 exceeds the budget by INR 1,500", () => {
  const status = getBudgetStatus(starterExpenses, MONTHLY_BUDGET, 8000);
  assert.equal(status.withinBudget, false);
  assert.equal(status.exceedsBudgetBy, 1500);
  assert.equal(status.remainingAfterProposed, -1500);
});

test("proposal exactly equal to the remaining balance fits", () => {
  const status = getBudgetStatus(starterExpenses, MONTHLY_BUDGET, 6500);
  assert.equal(status.withinBudget, true);
  assert.equal(status.exceedsBudgetBy, 0);
});

test("empty data and already-over-budget cases", () => {
  assert.equal(getTotalExpenses([]).totalSpent, 0);
  assert.deepEqual(getExpenseBreakdown([]).highestCategories, []);
  const over = getBudgetStatus([{ id: 1, category: "x", amount: 25000 }], 20000);
  assert.equal(over.remaining, -5000);
  assert.equal(over.overBudget, true);
});

test("calculations never mutate the starter array", () => {
  const before = JSON.stringify(starterExpenses);
  getExpenseBreakdown(starterExpenses);
  getBudgetStatus(starterExpenses, MONTHLY_BUDGET, 100);
  assert.equal(JSON.stringify(starterExpenses), before);
  assert.ok(Object.isFrozen(starterExpenses));
});
