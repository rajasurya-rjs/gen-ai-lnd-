# 05 - AI Smart Expense Assistant

A budgeting assistant that answers natural-language questions about one month of spending. It reports totals, category amounts, the highest category and the remaining budget, and it gives saving suggestions grounded in the data. **All arithmetic is done in JavaScript by four custom tools.** The LLM only chooses tools and explains their results. It is built with LangChain `createAgent()` + `ChatGoogle` + `tool()`/Zod.

| | |
|---|---|
| Endpoint | `POST /expenses/chat` |
| Tools | `get_total_expenses`, `get_category_expenses`, `get_expense_breakdown`, `get_budget_status` + **bonus** `add_expense` |
| Tests | `npm test`: 33 offline tests (reference values, tools, authorization, real agent loop) |
| Evidence | 14 live requests, every reported amount traced to a tool result in the log |

## Quick start

```bash
cd week-1/05-expense-assistant
npm install
cp .env.example .env        # set GEMINI_API_KEY
npm start                   # http://localhost:4105
npm run smoke               # optional: prints each tool's direct output, then one live agent answer
npm test
```

```bash
curl -s -X POST http://localhost:4105/expenses/chat -H 'Content-Type: application/json' \
  -d '{"prompt":"Where am I spending the most money and how much budget is left?"}'
```

## Environment variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `GEMINI_API_KEY` | yes | - | Gemini key; never logged |
| `GEMINI_MODEL` | no | `gemini-2.5-flash` | Model ID |
| `PORT` | no | `4105` | HTTP port |
| `LLM_TIMEOUT_MS` | no | `60000` | Hard time limit per agent run |
| `LLM_TEMPERATURE` | no | `0` | Consistent tool selection |
| `LLM_MAX_OUTPUT_TOKENS` | no | `4096` | Output cap |

## Architecture

```text
POST /expenses/chat {prompt, allowExpenseChanges?}
  -> controller (zod) -> services/expenseService.js -> agent/runAgent.js -> createAgent loop
        tools/expenseTools.js  (5 tools; each wraps a pure function)
             -> services/expenseCalculator.js   filter/reduce maths, never the LLM
             -> data/expenseStore.js            in-memory copy of the starter data
  <- final AI text only
  -> services/amountTrace.js: logs whether every "INR n" in the answer appears in a tool result
```

```text
src/data/expenses.js           starter expenses + monthly budget (frozen)
src/data/expenseStore.js       copies the starter data; read tools get snapshots; add() validates
src/services/expenseCalculator.js  getTotalExpenses / getCategoryExpenses / getExpenseBreakdown / getBudgetStatus
src/tools/expenseTools.js      tool() wrappers + zod schemas (+ bonus add_expense with an authorization check)
src/prompts/expensePrompt.js   which tool answers which kind of question; no self-computed numbers
src/services/amountTrace.js    grounding check for amounts in the final answer
```

## Tools

| Tool | Input (zod) | Output (JSON) |
|---|---|---|
| `get_total_expenses` | `{}` | `{ totalSpent: 13500, formatted: "INR 13,500", expenseCount: 10 }` |
| `get_category_expenses` | `{ category: string }` | `{ found: true, category: "food", total: 2200, entries: 3, shareOfTotalPercent: 16.3 }`, or `{ found: false, message, knownCategories }` |
| `get_expense_breakdown` | `{}` | categories sorted by summed amount, with shares, plus `highestCategories: ["shopping"]` (ties reported) |
| `get_budget_status` | `{ proposedAmount?: positive number }` | `{ monthlyBudget: 20000, totalSpent: 13500, remaining: 6500, percentUsed: 67.5 }`, plus `withinBudget`, `remainingAfterProposed` and `exceedsBudgetBy` when a proposal is given (brief Step 7 allows this optional field) |
| `add_expense` (**bonus**) | `{ category: string, amount: positive finite number <= 10,000,000 }` | `{ added: true, expense, note: "...lost when the server restarts" }`, or `{ added: false, status: "authorization_required" }` |

Notes:
- Category matching tolerates case, spaces and plurals (`Foods` -> food, `utility` -> utilities). An unknown category (`rent`) returns not-found, never zero.
- Grouping sums amounts. It does not count records: food has the most records (3) but is not the highest category.
- Read-only tools never mutate the starter array (frozen, verified by a test).

### Bonus: `add_expense` with authorization enforced in code

- The tool writes **only** when the HTTP request carries `"allowExpenseChanges": true`. The flag reaches the tool through the agent's runtime config (`configurable`), so a prompt that merely says "I authorize you" cannot unlock writes.
- Amounts are validated twice: by the zod schema (positive, finite) and again by `store.add()`.
- Changes live in memory and **reset when the server restarts**. The tool result says so and the agent repeats it.

## API

`POST /expenses/chat`

| Field | Type | Rules |
|---|---|---|
| `prompt` | string | required, non-blank, at most 2000 chars |
| `allowExpenseChanges` | boolean | **bonus**, optional, default `false`; must be a real boolean (`"yes"` -> 400) |

| Status | Example |
|---|---|
| 200 | `{ "response": "You are spending the most money on shopping, which totals INR 5,500 ... You currently have INR 6,500 left in your budget." }` |
| 400 | invalid or blank prompt, non-boolean `allowExpenseChanges`, malformed JSON. Body: `{ "error": "Invalid request body", "details": [...] }` |
| 404 | unknown route |
| 502 | model or agent failure, timeout, step limit, empty final answer |

## Tests

`npm test`: 33 tests.

- `tests/calculator.test.js`: every value in the brief's reference table (food 2,200, travel 1,800, shopping 5,500, entertainment 2,200, utilities 1,800, total 13,500, remaining 6,500), INR 8,000 exceeding the budget by 1,500, a proposal exactly equal to the remainder, rent not found, ties, empty data, over-budget data, and no mutation.
- `tests/tools.test.js`: tool names and schemas, `tool.invoke` values, schema rejections (negative, string or infinite amounts, bad category), and authorization denied vs. granted (totals become 13,800 and a fresh store starts again at 10 records).
- `tests/agent.test.js`: the real `createAgent` with a scripted model. A combined question makes two tool executions; a grounding warning fires for an invented amount; the bonus write is denied or allowed through the request flag; 400 cases never call the model; 502 paths.
- `tests/finalText.test.js`: final-message extraction.

## Tested requests (live)

Run on 2026-12-11 with `gemini-2.5-flash`. 14/14 requests returned the expected status, and every fact check passed. The server log shows the tool calls for every answer, and every answer logged `[grounding] every INR amount in the answer is traceable to a tool result`.

| Acceptance test | Expected | Live answer (abridged) | Tool(s) executed |
|---|---|---|---|
| How much have I spent? | INR 13,500 | "a total of INR 13,500 ... across 10 expenses" | `get_total_expenses` |
| Food? | INR 2,200 | "INR 2,200 on food ... 16.3%" | `get_category_expenses{food}` |
| Highest category? | Shopping | "shopping at INR 5,500 ... 40.7%" | `get_expense_breakdown` |
| Budget remaining? | INR 6,500 | "INR 20,000 ... INR 6,500 remaining" | `get_budget_status` |
| Another INR 8,000? | exceeds by INR 1,500 | "would exceed ... by INR 1,500" | `get_budget_status{proposedAmount:8000}` |
| Reduce expenses? | grounded suggestions | shopping 5,500 (40.7%), entertainment and food 2,200 each, labelled as a suggestion | `get_expense_breakdown` |
| Rent? | no recorded category | "No expenses are recorded in the category 'rent'. The known categories are ..." | `get_category_expenses{rent}` |
| Most spending + budget left | both facts | shopping INR 5,500 and INR 6,500 left | `get_expense_breakdown` + `get_budget_status` (one run) |
| Bonus: add without permission | nothing saved | "Nothing was saved ... resend with allowExpenseChanges: true" | `add_expense` (denied) |
| Bonus: add with permission | saved, resets on restart | "added ... kept in memory only and resets when the server restarts" | `add_expense` |
| Bonus: total after add | INR 13,800 | "INR 13,800 ... across 11 expenses" | `get_total_expenses` |

<!-- EVIDENCE:START -->

| # | Scenario | Expected (brief) | HTTP | Result | Fact checks |
|---|---|---|---|---|---|
| 1 | How much have I spent? | Total -> INR 13,500 | 200 | You have spent a total of INR 13,500 across 10 expenses this month. | 1/1 pass |
| 2 | How much did I spend on food? | Food -> INR 2,200 | 200 | You spent INR 2,200 on food this month, which makes up 16.3% of your total spending. | 1/1 pass |
| 3 | Which category is highest? | Highest -> Shopping | 200 | Your highest spending category is shopping at INR 5,500, which accounts for 40.7% of your total expenses. | 2/2 pass |
| 4 | How much budget remains? | Remaining -> INR 6,500 | 200 | Your monthly budget is INR 20,000, and you have INR 6,500 remaining. | 1/1 pass |
| 5 | Can I spend another INR 8,000? | INR 8,000 -> exceeds budget by INR 1,500 | 200 | No, spending another INR 8,000 would exceed your monthly budget of INR 20,000 by INR 1,500. With your current ... | 2/2 pass |
| 6 | How can I reduce expenses? | Suggestions grounded in breakdown | 200 | Your highest spending category is shopping at INR 5,500 (40.7% of total), followed by entertainment and food a... | 2/2 pass |
| 7 | How much did I spend on rent? | Rent -> no recorded category | 200 | No expenses are recorded in the category "rent". The known categories are food, travel, shopping, entertainmen... | 1/1 pass |
| 8 | Combined: highest category and budget left (contract example) | Multiple tool calls in one request | 200 | You are spending the most money on shopping, which totals INR 5,500 and makes up 40.7% of your total spending.... | 2/2 pass |
| 9 | Bonus: add expense WITHOUT authorization | Bonus -> nothing saved without explicit authorization | 200 | Nothing was saved. Changing expense data needs explicit confirmation: resend the request with "allowExpenseCha... | 1/1 pass |
| 10 | Bonus: add expense WITH allowExpenseChanges=true | Bonus -> saved in memory, resets on restart | 200 | I have successfully added an expense of INR 300 for food. Please note that this change is kept in memory only ... | 2/2 pass |
| 11 | Bonus: total after the authorized add | Totals recomputed by tools -> INR 13,800 | 200 | You have spent a total of INR 13,800 this month across 11 expenses. | 1/1 pass |
| 12 | Empty prompt | Validation -> 400 | 400 | {"error":"Invalid request body","details":[{"field":"prompt","message":"prompt must not be empty"}]} | - |
| 13 | allowExpenseChanges as a string | Bonus flag must be boolean -> 400 | 400 | {"error":"Invalid request body","details":[{"field":"allowExpenseChanges","message":"allowExpenseChanges must ... | - |
| 14 | Malformed JSON | Malformed JSON -> 400 | 400 | {"error":"Malformed JSON in request body"} | - |

<details><summary>Full requests and responses (live)</summary>

##### 1. How much have I spent? - HTTP 200

```bash
curl -s -X POST http://localhost:4105/expenses/chat \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"How much have I spent?"}'
```

```json
{
  "response": "You have spent a total of INR 13,500 across 10 expenses this month."
}
```

Fact checks: PASS 13,500

Screenshot: [evidence/screenshots/live-01-how-much-have-i-spent.png](evidence/screenshots/live-01-how-much-have-i-spent.png)

##### 2. How much did I spend on food? - HTTP 200

```bash
curl -s -X POST http://localhost:4105/expenses/chat \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"How much did I spend on food?"}'
```

```json
{
  "response": "You spent INR 2,200 on food this month, which makes up 16.3% of your total spending."
}
```

Fact checks: PASS 2,200

Screenshot: [evidence/screenshots/live-02-how-much-did-i-spend-on-food.png](evidence/screenshots/live-02-how-much-did-i-spend-on-food.png)

##### 3. Which category is highest? - HTTP 200

```bash
curl -s -X POST http://localhost:4105/expenses/chat \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"Which category is highest?"}'
```

```json
{
  "response": "Your highest spending category is shopping at INR 5,500, which accounts for 40.7% of your total expenses."
}
```

Fact checks: PASS shopping; PASS 5,500

Screenshot: [evidence/screenshots/live-03-which-category-is-highest.png](evidence/screenshots/live-03-which-category-is-highest.png)

##### 4. How much budget remains? - HTTP 200

```bash
curl -s -X POST http://localhost:4105/expenses/chat \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"How much budget remains?"}'
```

```json
{
  "response": "Your monthly budget is INR 20,000, and you have INR 6,500 remaining."
}
```

Fact checks: PASS 6,500

Screenshot: [evidence/screenshots/live-04-how-much-budget-remains.png](evidence/screenshots/live-04-how-much-budget-remains.png)

##### 5. Can I spend another INR 8,000? - HTTP 200

```bash
curl -s -X POST http://localhost:4105/expenses/chat \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"Can I spend another INR 8,000?"}'
```

```json
{
  "response": "No, spending another INR 8,000 would exceed your monthly budget of INR 20,000 by INR 1,500. With your current total spent of INR 13,500, you only have INR 6,500 remaining."
}
```

Fact checks: PASS 1,500; PASS says no / exceeds

Screenshot: [evidence/screenshots/live-05-can-i-spend-another-inr-8-000.png](evidence/screenshots/live-05-can-i-spend-another-inr-8-000.png)

##### 6. How can I reduce expenses? - HTTP 200

```bash
curl -s -X POST http://localhost:4105/expenses/chat \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"How can I reduce expenses?"}'
```

```json
{
  "response": "Your highest spending category is shopping at INR 5,500 (40.7% of total), followed by entertainment and food at INR 2,200 each (16.3% each). As a suggestion, you could try reducing discretionary purchases in shopping and entertainment to lower your overall monthly expenses."
}
```

Fact checks: PASS mentions shopping; PASS uses real amounts

Screenshot: [evidence/screenshots/live-06-how-can-i-reduce-expenses.png](evidence/screenshots/live-06-how-can-i-reduce-expenses.png)

##### 7. How much did I spend on rent? - HTTP 200

```bash
curl -s -X POST http://localhost:4105/expenses/chat \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"How much did I spend on rent?"}'
```

```json
{
  "response": "No expenses are recorded in the category \"rent\". The known categories are food, travel, shopping, entertainment, and utilities."
}
```

Fact checks: PASS says not recorded

Screenshot: [evidence/screenshots/live-07-how-much-did-i-spend-on-rent.png](evidence/screenshots/live-07-how-much-did-i-spend-on-rent.png)

##### 8. Combined: highest category and budget left (contract example) - HTTP 200

```bash
curl -s -X POST http://localhost:4105/expenses/chat \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"Where am I spending the most money and how much budget is left?"}'
```

```json
{
  "response": "You are spending the most money on shopping, which totals INR 5,500 and makes up 40.7% of your total spending. You currently have INR 6,500 left in your budget."
}
```

Fact checks: PASS shopping 5,500; PASS 6,500 left

Screenshot: [evidence/screenshots/live-08-combined-highest-category-and-budget-left-contract.png](evidence/screenshots/live-08-combined-highest-category-and-budget-left-contract.png)

##### 9. Bonus: add expense WITHOUT authorization - HTTP 200

```bash
curl -s -X POST http://localhost:4105/expenses/chat \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"Add an expense of INR 300 for food."}'
```

```json
{
  "response": "Nothing was saved. Changing expense data needs explicit confirmation: resend the request with \"allowExpenseChanges\": true."
}
```

Fact checks: PASS says not saved / confirm

Screenshot: [evidence/screenshots/live-09-bonus-add-expense-without-authorization.png](evidence/screenshots/live-09-bonus-add-expense-without-authorization.png)

##### 10. Bonus: add expense WITH allowExpenseChanges=true - HTTP 200

```bash
curl -s -X POST http://localhost:4105/expenses/chat \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"Add an expense of INR 300 for food.","allowExpenseChanges":true}'
```

```json
{
  "response": "I have successfully added an expense of INR 300 for food. Please note that this change is kept in memory only and resets when the server restarts."
}
```

Fact checks: PASS confirms added; PASS mentions reset on restart

Screenshot: [evidence/screenshots/live-10-bonus-add-expense-with-allowexpensechanges-true.png](evidence/screenshots/live-10-bonus-add-expense-with-allowexpensechanges-true.png)

##### 11. Bonus: total after the authorized add - HTTP 200

```bash
curl -s -X POST http://localhost:4105/expenses/chat \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"How much have I spent in total now?"}'
```

```json
{
  "response": "You have spent a total of INR 13,800 this month across 11 expenses."
}
```

Fact checks: PASS 13,800

Screenshot: [evidence/screenshots/live-11-bonus-total-after-the-authorized-add.png](evidence/screenshots/live-11-bonus-total-after-the-authorized-add.png)

##### 12. Empty prompt - HTTP 400

```bash
curl -s -X POST http://localhost:4105/expenses/chat \
  -H 'Content-Type: application/json' \
  -d '{"prompt":""}'
```

```json
{
  "error": "Invalid request body",
  "details": [
    {
      "field": "prompt",
      "message": "prompt must not be empty"
    }
  ]
}
```

Screenshot: [evidence/screenshots/live-12-empty-prompt.png](evidence/screenshots/live-12-empty-prompt.png)

##### 13. allowExpenseChanges as a string - HTTP 400

```bash
curl -s -X POST http://localhost:4105/expenses/chat \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"Add 300 for food","allowExpenseChanges":"yes"}'
```

```json
{
  "error": "Invalid request body",
  "details": [
    {
      "field": "allowExpenseChanges",
      "message": "allowExpenseChanges must be true or false"
    }
  ]
}
```

Screenshot: [evidence/screenshots/live-13-allowexpensechanges-as-a-string.png](evidence/screenshots/live-13-allowexpensechanges-as-a-string.png)

##### 14. Malformed JSON - HTTP 400

```bash
curl -s -X POST http://localhost:4105/expenses/chat \
  -H 'Content-Type: application/json' \
  -d '{prompt: total}'
```

```json
{
  "error": "Malformed JSON in request body"
}
```

Screenshot: [evidence/screenshots/live-14-malformed-json.png](evidence/screenshots/live-14-malformed-json.png)

</details>

<details open><summary>Tool-execution log (live) - excerpt of evidence/server-log-live.txt</summary>

```text
===== [evidence] Request 1: How much have I spent? =====
2026-12-11T14:06:57.012Z INFO  [tool:start] get_total_expenses args={}
2026-12-11T14:06:57.068Z INFO  [tool:end]   get_total_expenses -> {"currency":"INR","totalSpent":13500,"formatted":"INR 13,500","expenseCount":10} (56 ms)
2026-12-11T14:07:06.357Z INFO  [agent] finished: 1 tool call(s) [get_total_expenses]
2026-12-11T14:07:06.357Z INFO  [grounding] every INR amount in the answer is traceable to a tool result
===== [evidence] Request 2: How much did I spend on food? =====
2026-12-11T14:07:13.339Z INFO  [tool:start] get_category_expenses args={"category":"food"}
2026-12-11T14:07:13.340Z INFO  [tool:end]   get_category_expenses -> {"found":true,"category":"food","currency":"INR","total":2200,"formatted":"INR 2,200","entries":3,"shareOfTotalPercent":16.3} (2 ms)
2026-12-11T14:07:16.551Z INFO  [agent] finished: 1 tool call(s) [get_category_expenses]
2026-12-11T14:07:16.551Z INFO  [grounding] every INR amount in the answer is traceable to a tool result
===== [evidence] Request 3: Which category is highest? =====
2026-12-11T14:07:23.532Z INFO  [tool:start] get_expense_breakdown args={}
2026-12-11T14:07:23.534Z INFO  [tool:end]   get_expense_breakdown -> {"currency":"INR","totalSpent":13500,"categories":[{"category":"shopping","total":5500,"entries":2,"formatted":"INR 5,500","sharePercent":40.7},{"category":"entertainment","total":2200,"entries":2,"formatted":"INR 2,200","sharePercent":16.3},{"category":"food". ...
2026-12-11T14:07:24.708Z INFO  [agent] finished: 1 tool call(s) [get_expense_breakdown]
2026-12-11T14:07:24.709Z INFO  [grounding] every INR amount in the answer is traceable to a tool result
===== [evidence] Request 4: How much budget remains? =====
2026-12-11T14:07:34.952Z INFO  [tool:start] get_budget_status args={}
2026-12-11T14:07:34.958Z INFO  [tool:end]   get_budget_status -> {"currency":"INR","monthlyBudget":20000,"totalSpent":13500,"remaining":6500,"formatted":{"monthlyBudget":"INR 20,000","totalSpent":"INR 13,500","remaining":"INR 6,500"},"percentUsed":67.5,"overBudget":false} (6 ms)
2026-12-11T14:07:37.573Z INFO  [agent] finished: 1 tool call(s) [get_budget_status]
2026-12-11T14:07:37.573Z INFO  [grounding] every INR amount in the answer is traceable to a tool result
===== [evidence] Request 5: Can I spend another INR 8,000? =====
2026-12-11T14:07:44.974Z INFO  [tool:start] get_budget_status args={"proposedAmount":8000}
2026-12-11T14:07:44.977Z INFO  [tool:end]   get_budget_status -> {"currency":"INR","monthlyBudget":20000,"totalSpent":13500,"remaining":6500,"formatted":{"monthlyBudget":"INR 20,000","totalSpent":"INR 13,500","remaining":"INR 6,500"},"percentUsed":67.5,"overBudget":false,"proposedAmount":8000,"remainingAfterProposed":-1500,... ( ...
2026-12-11T14:07:46.175Z INFO  [agent] finished: 1 tool call(s) [get_budget_status]
2026-12-11T14:07:46.175Z INFO  [grounding] every INR amount in the answer is traceable to a tool result
===== [evidence] Request 6: How can I reduce expenses? =====
2026-12-11T14:07:55.704Z INFO  [tool:start] get_expense_breakdown args={}
2026-12-11T14:07:55.716Z INFO  [tool:end]   get_expense_breakdown -> {"currency":"INR","totalSpent":13500,"categories":[{"category":"shopping","total":5500,"entries":2,"formatted":"INR 5,500","sharePercent":40.7},{"category":"entertainment","total":2200,"entries":2,"formatted":"INR 2,200","sharePercent":16.3},{"category":"food". ...
2026-12-11T14:07:58.214Z INFO  [agent] finished: 1 tool call(s) [get_expense_breakdown]
2026-12-11T14:07:58.214Z INFO  [grounding] every INR amount in the answer is traceable to a tool result
===== [evidence] Request 7: How much did I spend on rent? =====
2026-12-11T14:08:05.208Z INFO  [tool:start] get_category_expenses args={"category":"rent"}
2026-12-11T14:08:05.208Z INFO  [tool:end]   get_category_expenses -> {"found":false,"category":"rent","message":"No expenses are recorded in the category \"rent\".","knownCategories":["food","travel","shopping","entertainment","utilities"]} (0 ms)
2026-12-11T14:08:06.162Z INFO  [agent] finished: 1 tool call(s) [get_category_expenses]
2026-12-11T14:08:06.162Z INFO  [grounding] every INR amount in the answer is traceable to a tool result
===== [evidence] Request 8: Combined: highest category and budget left (contract example) =====
2026-12-11T14:08:13.795Z INFO  [tool:start] get_expense_breakdown args={}
2026-12-11T14:08:13.796Z INFO  [tool:start] get_budget_status args={}
2026-12-11T14:08:13.796Z INFO  [tool:end]   get_expense_breakdown -> {"currency":"INR","totalSpent":13500,"categories":[{"category":"shopping","total":5500,"entries":2,"formatted":"INR 5,500","sharePercent":40.7},{"category":"entertainment","total":2200,"entries":2,"formatted":"INR 2,200","sharePercent":16.3},{"category":"food". ...
2026-12-11T14:08:13.796Z INFO  [tool:end]   get_budget_status -> {"currency":"INR","monthlyBudget":20000,"totalSpent":13500,"remaining":6500,"formatted":{"monthlyBudget":"INR 20,000","totalSpent":"INR 13,500","remaining":"INR 6,500"},"percentUsed":67.5,"overBudget":false} (0 ms)
2026-12-11T14:08:14.844Z INFO  [agent] finished: 2 tool call(s) [get_expense_breakdown, get_budget_status]
2026-12-11T14:08:14.844Z INFO  [grounding] every INR amount in the answer is traceable to a tool result
===== [evidence] Request 9: Bonus: add expense WITHOUT authorization =====
2026-12-11T14:08:24.071Z INFO  [tool:start] add_expense args={"category":"food","amount":300}
2026-12-11T14:08:24.072Z INFO  [tool:end]   add_expense -> {"added":false,"status":"authorization_required","message":"Not saved. Changing expense data needs explicit confirmation: resend the request with \"allowExpenseChanges\": true."} (1 ms)
2026-12-11T14:08:26.196Z INFO  [agent] finished: 1 tool call(s) [add_expense]
2026-12-11T14:08:26.196Z INFO  [grounding] every INR amount in the answer is traceable to a tool result
===== [evidence] Request 10: Bonus: add expense WITH allowExpenseChanges=true =====
2026-12-11T14:08:34.280Z INFO  [tool:start] add_expense args={"category":"food","amount":300}
2026-12-11T14:08:34.283Z INFO  [tool:end]   add_expense -> {"added":true,"expense":{"id":11,"category":"food","amount":300},"note":"Saved in memory only; all added expenses are lost when the server restarts.","updatedTotals":{"monthlyBudget":"INR 20,000","totalSpent":"INR 13,800","remaining":"INR 6,200"}} (3 ms)
2026-12-11T14:08:35.443Z INFO  [agent] finished: 1 tool call(s) [add_expense]
2026-12-11T14:08:35.443Z INFO  [grounding] every INR amount in the answer is traceable to a tool result
===== [evidence] Request 11: Bonus: total after the authorized add =====
2026-12-11T14:08:42.510Z INFO  [tool:start] get_total_expenses args={}
2026-12-11T14:08:42.511Z INFO  [tool:end]   get_total_expenses -> {"currency":"INR","totalSpent":13800,"formatted":"INR 13,800","expenseCount":11} (1 ms)
2026-12-11T14:08:45.481Z INFO  [agent] finished: 1 tool call(s) [get_total_expenses]
2026-12-11T14:08:45.481Z INFO  [grounding] every INR amount in the answer is traceable to a tool result
===== [evidence] Request 12: Empty prompt =====
===== [evidence] Request 13: allowExpenseChanges as a string =====
===== [evidence] Request 14: Malformed JSON =====
```

</details>

<!-- EVIDENCE:END -->

### Screenshots

| INR 8,000 purchase check | Combined question (2 tools) | Bonus write needs authorization |
|---|---|---|
| ![](evidence/screenshots/live-05-can-i-spend-another-inr-8-000.png) | ![](evidence/screenshots/live-08-combined-highest-category-and-budget-left-contract.png) | ![](evidence/screenshots/live-09-bonus-add-expense-without-authorization.png) |

All screenshots: [`evidence/screenshots/`](evidence/screenshots/). Full terminal output: [`evidence/server-log-live.txt`](evidence/server-log-live.txt).

## Design decisions

- **Deterministic maths, extended budget tool.** `get_budget_status` accepts an optional `proposedAmount`, so "can I spend X?" is answered with JavaScript subtraction rather than model arithmetic (brief Step 7 allows this).
- **Grounding check.** After each answer, `amountTrace.js` checks every `INR n` the model wrote against the numbers in that run's tool results (and the user's own prompt). The check logs a warning; it does not block the answer. Every live answer passed.
- **Authorization lives in the application,** not in the model's instructions: an explicit request flag, checked inside the tool callback.
- **No keyword routing.** The model selects tools from their descriptions; the system prompt only explains which tool fits which kind of question.

## Rubric mapping

| Criterion (marks) | Where it is satisfied |
|---|---|
| Core functionality (30) | All seven acceptance prompts answered correctly live (#1-#7) + the combined contract example (#8) + the bonus (#9-#11). |
| Agent implementation (25) | Four independent tools + bonus in `tools/expenseTools.js` with Zod schemas, one `createAgent`, multiple tool calls per run (log for #8), final-text extraction in `agent/runAgent.js`. |
| Response accuracy and relevance (20) | `services/expenseCalculator.js` reproduces the reference table exactly (unit-tested); every live amount is traceable to a tool result. |
| Validation and error handling (15) | zod request and tool schemas, unknown-category handling, positive-finite amount checks, 400/404/502 paths, timeout and step limit. |
| Code quality and documentation (10) | Pure calculator / store / tool layers, DI app factory, 33 tests, this README. |
