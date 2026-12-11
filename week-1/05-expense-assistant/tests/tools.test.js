import { test } from "node:test";
import assert from "node:assert/strict";
import { createExpenseStore } from "../src/data/expenseStore.js";
import { createExpenseTools } from "../src/tools/expenseTools.js";
import { starterExpenses } from "../src/data/expenses.js";
import { findUntracedAmounts } from "../src/services/amountTrace.js";

const toolsFor = (store = createExpenseStore()) => Object.fromEntries(createExpenseTools(store).map((t) => [t.name, t]));
const call = async (t, args, config) => JSON.parse(await t.invoke(args, config));

test("four required tools + bonus tool, each with a distinct name and zod schema", () => {
  const tools = createExpenseTools(createExpenseStore());
  assert.deepEqual(
    tools.map((t) => t.name),
    ["get_total_expenses", "get_category_expenses", "get_expense_breakdown", "get_budget_status", "add_expense"]
  );
  for (const t of tools) assert.ok(t.schema && t.description.length > 20);
});

test("tool.invoke returns the reference values", async () => {
  const t = toolsFor();
  assert.equal((await call(t.get_total_expenses, {})).totalSpent, 13500);
  assert.equal((await call(t.get_category_expenses, { category: "food" })).total, 2200);
  assert.deepEqual((await call(t.get_expense_breakdown, {})).highestCategories, ["shopping"]);
  assert.equal((await call(t.get_budget_status, {})).remaining, 6500);
  assert.equal((await call(t.get_budget_status, { proposedAmount: 8000 })).exceedsBudgetBy, 1500);
  assert.equal((await call(t.get_category_expenses, { category: "rent" })).found, false);
});

test("schemas reject invalid arguments", async () => {
  const t = toolsFor();
  await assert.rejects(t.get_category_expenses.invoke({ category: 7 }), /did not match expected schema/);
  await assert.rejects(t.get_budget_status.invoke({ proposedAmount: -5 }), /did not match expected schema/);
  await assert.rejects(t.get_budget_status.invoke({ proposedAmount: "8000" }), /did not match expected schema/);
  await assert.rejects(t.add_expense.invoke({ category: "food", amount: 0 }), /did not match expected schema/);
  await assert.rejects(t.add_expense.invoke({ category: "food", amount: Infinity }), /did not match expected schema/);
  await assert.rejects(t.add_expense.invoke({ category: "<script>", amount: 5 }), /did not match expected schema/);
});

test("bonus add_expense: refuses to write without explicit authorization", async () => {
  const store = createExpenseStore();
  const t = toolsFor(store);
  const denied = await call(t.add_expense, { category: "food", amount: 300 });
  assert.equal(denied.added, false);
  assert.equal(denied.status, "authorization_required");
  const deniedFalse = await call(t.add_expense, { category: "food", amount: 300 }, { configurable: { allowExpenseChanges: false } });
  assert.equal(deniedFalse.added, false);
  assert.equal(store.list().length, 10);
});

test("bonus add_expense: writes when authorized, then totals update; starter data untouched", async () => {
  const store = createExpenseStore();
  const t = toolsFor(store);
  const ok = await call(t.add_expense, { category: "Food", amount: 300 }, { configurable: { allowExpenseChanges: true } });
  assert.equal(ok.added, true);
  assert.deepEqual(ok.expense, { id: 11, category: "food", amount: 300 });
  assert.match(ok.note, /lost when the server restarts/);
  assert.equal((await call(t.get_total_expenses, {})).totalSpent, 13800);
  assert.equal((await call(t.get_category_expenses, { category: "food" })).total, 2500);
  assert.equal(starterExpenses.length, 10);
  assert.equal(createExpenseStore().list().length, 10, "a fresh store (restart) starts from the starter data again");
});

test("store.add validates amounts in code too (defence in depth)", () => {
  const store = createExpenseStore();
  for (const amount of [0, -1, NaN, Infinity, "5"]) assert.throws(() => store.add({ category: "food", amount }), RangeError);
});

test("findUntracedAmounts flags numbers that no tool returned", () => {
  const tool = ['{"totalSpent":13500,"formatted":"INR 13,500"}'];
  assert.deepEqual(findUntracedAmounts("You spent INR 13,500.", tool), []);
  assert.deepEqual(findUntracedAmounts("You spent INR 14,000 (Rs. 13,500).", tool), [14000]);
  assert.deepEqual(findUntracedAmounts("Can you spend INR 8,000?", tool, "Can I spend another INR 8,000?"), []);
});
