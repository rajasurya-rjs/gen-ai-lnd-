import { tool } from "langchain";
import * as z from "zod";
import {
  getTotalExpenses,
  getCategoryExpenses,
  getExpenseBreakdown,
  getBudgetStatus,
} from "../services/expenseCalculator.js";

const json = (value) => JSON.stringify(value);
const noArgs = z.object({});

/**
 * Builds the agent's tools around one expense store. Each tool is independent
 * and returns compact JSON; the model only interprets it.
 */
export function createExpenseTools(store) {
  const totalTool = tool(async () => json(getTotalExpenses(store.list())), {
    name: "get_total_expenses",
    description: "Total amount spent this month across all categories (INR). Use for 'how much have I spent' questions.",
    schema: noArgs,
  });

  const categoryTool = tool(async ({ category }) => json(getCategoryExpenses(store.list(), category)), {
    name: "get_category_expenses",
    description:
      "Amount spent in ONE category this month (INR), or found:false with the list of known categories if nothing is recorded there.",
    schema: z.object({
      category: z.string().trim().min(1).max(50).describe("Category name, e.g. food, travel, shopping, entertainment, utilities"),
    }),
  });

  const breakdownTool = tool(async () => json(getExpenseBreakdown(store.list())), {
    name: "get_expense_breakdown",
    description:
      "Spending grouped by category, sorted from highest to lowest, with each category's share of total and the highest category. Use for comparisons, 'where do I spend most' and saving suggestions.",
    schema: noArgs,
  });

  const budgetTool = tool(
    async ({ proposedAmount }) => json(getBudgetStatus(store.list(), store.monthlyBudget, proposedAmount)),
    {
      name: "get_budget_status",
      description:
        "Monthly budget, total spent and remaining balance (INR). Pass proposedAmount to check whether an additional purchase fits; the result then includes remainingAfterProposed and exceedsBudgetBy.",
      schema: z.object({
        proposedAmount: z
          .number()
          .positive()
          .finite()
          .optional()
          .describe("Optional extra amount in INR the user wants to spend"),
      }),
    }
  );

  /**
   * BONUS: the only tool that writes. Authorization is enforced HERE in code:
   * the request must carry allowExpenseChanges=true (passed through the
   * agent's runtime config). A prompt saying "I authorize you" is not enough.
   */
  const addExpenseTool = tool(
    async ({ category, amount }, config) => {
      if (config?.configurable?.allowExpenseChanges !== true) {
        return json({
          added: false,
          status: "authorization_required",
          message:
            'Not saved. Changing expense data needs explicit confirmation: resend the request with "allowExpenseChanges": true.',
        });
      }
      const expense = store.add({ category, amount });
      return json({
        added: true,
        expense,
        note: "Saved in memory only; all added expenses are lost when the server restarts.",
        updatedTotals: getBudgetStatus(store.list(), store.monthlyBudget).formatted,
      });
    },
    {
      name: "add_expense",
      description:
        "Record a NEW expense. Only use when the user explicitly asks to add or record an expense and gives both an amount and a category.",
      schema: z.object({
        category: z
          .string()
          .trim()
          .min(1)
          .max(40)
          .regex(/^[A-Za-z][A-Za-z &-]*$/, "category must be letters, spaces, & or -")
          .describe("Expense category, e.g. food"),
        amount: z.number().positive().finite().max(10_000_000).describe("Positive amount in INR"),
      }),
    }
  );

  return [totalTool, categoryTool, breakdownTool, budgetTool, addExpenseTool];
}
