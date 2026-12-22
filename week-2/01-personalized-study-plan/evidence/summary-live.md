Live run 2026-12-22T06:13:02.245Z against http://localhost:4201, model gemini-2.5-flash.

| # | Scenario | Brief expectation | HTTP | StudyPlan count | LLM calls | Checks |
|---|---|---|---|---|---|---|
| 1 | Preview: React goal (deadline today+4, 1.5 h/day) | Goal four days after today, 1.5 hours/day -> 5 inclusive days; 7.5-hour budget | 200 | 0 -> 0 | 1 | 12/12 pass |
| 2 | Regenerate preview (same goal) | Preview and regenerate -> no new StudyPlan documents | 200 | 0 -> 0 | 1 | 11/11 pass |
| 3 | Confirm the regenerated preview | Confirm preview -> one saved plan with correct goalId | 201 | 0 -> 1 | 0 | 7/7 pass |
| 4 | Bonus: confirm the same preview again (double click) | Bonus: duplicate confirmation prevented | 200 | 1 -> 1 | 0 | 5/5 pass |
| 5 | Edit the React goal (hoursPerDay 1.5 -> 2) after preview #1 | (setup for the stale-preview test) | 200 | 1 -> 1 | 0 | 3/3 pass |
| 6 | Confirm preview #1 after the goal was edited | Goal edited after preview -> HTTP 409; request a new preview | 409 | 1 -> 1 | 0 | 5/5 pass |
| 7 | Fresh preview after the edit uses the new DB hours | Fetch goal details from MongoDB (never trust client hours) | 200 | 1 -> 1 | 1 | 11/11 pass |
| 8 | Restore the React goal to 1.5 h/day | (cleanup) | 200 | 1 -> 1 | 0 | 2/2 pass |
| 9 | Preview: deadline today (2 h/day) | Deadline today -> one-day plan | 200 | 1 -> 1 | 1 | 10/10 pass |
| 10 | Preview: deadline yesterday | Past deadline -> HTTP 400; no model invocation | 400 | 1 -> 1 | 0 | 4/4 pass |
| 11 | Preview: deadline today+30 (31 inclusive days) | Over 30 days -> HTTP 400; no model invocation | 400 | 1 -> 1 | 0 | 4/4 pass |
| 12 | Preview: invalid ID 'abc' | Invalid ID -> HTTP 400 | 400 | 1 -> 1 | 0 | 3/3 pass |
| 13 | Preview: unknown (well-formed) ID | Unknown ID -> HTTP 404 | 404 | 1 -> 1 | 0 | 3/3 pass |
| 14 | Confirm: unknown (well-formed) ID | Unknown ID -> HTTP 404 (confirm) | 404 | 1 -> 1 | 0 | 3/3 pass |
| 15 | Preview: malformed JSON | Malformed input -> HTTP 400 | 400 | 1 -> 1 | 0 | 3/3 pass |
| 16 | Preview: client tries to send hoursPerDay/deadline | Never trust client-supplied hours or deadline | 400 | 1 -> 1 | 0 | 3/3 pass |
| 17 | Confirm: blank generatedPlan | Reject blank text | 400 | 1 -> 1 | 0 | 3/3 pass |
| 18 | Confirm: 50,001-character generatedPlan | Reject text over 50,000 characters | 400 | 1 -> 1 | 0 | 3/3 pass |
| 19 | Retired coupled endpoint POST /api/plans/generate | Old generate-and-save path removed | 410 | 1 -> 1 | 0 | 3/3 pass |
| 20 | Assistant chat (stateless, same LangChain model) | Existing AI assistant still works | 200 | 1 -> 1 | 1 | 4/4 pass |
| 21 | INDUCED: unknown model name (GEMINI_MODEL=gemini-0-nonexistent) | Model failure -> HTTP 502; no saved plan | 502 | 1 -> 1 | (separate process) | 3/3 pass |
| 22 | INDUCED: LLM_MAX_OUTPUT_TOKENS=64 (answer cut off by the token cap) | Empty/unusable model answer -> HTTP 502; no saved plan | 502 | 1 -> 1 | (separate process) | 3/3 pass |

Time allocation of each generated preview (parsed from the text):

| # | Preview | Days | Budget (h) | Hours per day heading | Session minutes per day | Total session hours |
|---|---|---|---|---|---|---|
| 1 | Preview: React goal (deadline today+4, 1.5 h/day) | 5 | 7.5 | 1.5 / 1.5 / 1.5 / 1.5 / 1.5 | 90 / 90 / 90 / 90 / 90 | 7.5 |
| 2 | Regenerate preview (same goal) | 5 | 7.5 | 1.5 / 1.5 / 1.5 / 1.5 / 1.5 | 90 / 90 / 90 / 90 / 90 | 7.5 |
| 7 | Fresh preview after the edit uses the new DB hours | 5 | 10 | 2 / 2 / 2 / 2 / 2 | 120 / 120 / 120 / 120 / 120 | 10 |
| 9 | Preview: deadline today (2 h/day) | 1 | 2 | 2 | 120 | 2 |
