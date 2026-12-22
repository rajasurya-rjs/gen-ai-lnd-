# Week 2 / 01 - Personalized AI Study Plan Generator (StudyPilot extension)

This folder starts from the course's **StudyPilot starter** (`level3/study-pilot-ai`: React + Vite client, Express + Mongoose server, the LangChain `ChatGoogleGenerativeAI` model and the class-3 planner prompt) and extends it. Before this change, the AI plan generator created a plan and saved it in the same request. Now a student first **previews** a day-wise plan built from the goal saved in MongoDB. They can **regenerate** it and edit the draft. Only when they **confirm** is it saved as a `StudyPlan` with `source: "ai"`. JavaScript computes the inclusive UTC calendar days and the hour budget from the database goal, rejects past deadlines and plans over 30 days, and checks the model's draft against that budget. If the goal was edited after the preview, confirm returns 409. Confirm never calls Gemini.

| | |
|---|---|
| Endpoints | `POST /api/plans/preview` (generate, no DB write), `POST /api/plans/confirm` (save the approved draft, no model call); starter CRUD for goals and plans; stateless `POST /api/ai/chat` |
| AI layer | One `ChatGoogleGenerativeAI` instance (`@langchain/google-genai`) built in `services/llm.service.js`, injected into `createApp()`, used through `llm.invoke([SystemMessage, HumanMessage])` |
| Model | `GEMINI_MODEL` from `.env`; defaults to `gemini-2.5-flash`, which was used for the live run |
| Deterministic rules | `src/domain/studyWindow.js` (pure: inclusive UTC days, budget, 400 for past deadlines or more than 30 days, injectable clock) and `src/domain/planCheck.js` (the draft must stay within the days and hours) |
| Bonus | Duplicate confirmation is prevented with a server-issued `previewId` and a unique partial index. A replay returns `200` + `Idempotent-Replay: true`, and concurrent double clicks save one document |
| Tests | `npm test` runs 56 offline tests (node:test + mongodb-memory-server + a stub LLM). No key, MongoDB server or network is needed |
| Evidence | 22 live API scenarios and 11 Playwright screenshots of the real UI, with real Gemini and local MongoDB. Server logs and mongosh counts are captured before and after every step: see [Tested scenarios](#tested-scenarios-live-gemini--mongodb) |

## Quick start

```bash
# 0. MongoDB 8 locally (or use any MongoDB URI in MONGO_URI)
brew tap mongodb/brew && brew install mongodb-community && brew services start mongodb-community

# 1. API (port 4201)
cd week-2/01-personalized-study-plan/server
npm install
cp .env.example .env          # set GEMINI_API_KEY (MONGO_URI defaults to mongodb://127.0.0.1:27017/w2_studypilot)
npm run seed                  # synthetic React goal: Hooks/Routing/Redux, deadline today+4 (UTC), 1.5 h/day, Beginner
npm start                     # http://localhost:4201
npm run smoke                 # optional: one llm.invoke() to confirm the key and model
npm test                      # offline: 56 tests, no key / MongoDB / network needed

# 2. React client (port 5201, proxies /api -> 4201)
cd ../client
npm install
npm run dev                   # http://localhost:5201 -> Plans page -> "Personalized AI study plan"
```

```bash
GOAL_ID=$(curl -s localhost:4201/api/goals | node -pe 'JSON.parse(require("fs").readFileSync(0)).find(g=>g.subject==="React")._id')
curl -s -X POST localhost:4201/api/plans/preview -H 'Content-Type: application/json' -d "{\"goalId\":\"$GOAL_ID\"}"
```

`npm run seed -- --reset` empties the `studygoals` and `studyplans` collections of this database first. `npm test` uses `mongodb-memory-server`. The first run downloads a `mongod` binary into the user cache. If you want it to reuse a local install instead, run `MONGOMS_SYSTEM_BINARY=$(which mongod) npm test`.

## Environment variables (`server/.env`)

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `GEMINI_API_KEY` | yes | - | Passed to `ChatGoogleGenerativeAI({ apiKey })`. Checked at startup and never logged (the logger redacts key-shaped strings) |
| `GEMINI_MODEL` | no | `gemini-2.5-flash` | Model ID. The starter hard-coded a model; here it comes from env |
| `LLM_TEMPERATURE` | no | `0.4` | Low-moderate. Regenerate still gives a different draft |
| `LLM_MAX_OUTPUT_TOKENS` | no | `8192` | 2.5-flash spends part of the budget on thinking. A plan cut off at this cap (`finishReason=MAX_TOKENS`) is rejected with 502 |
| `LLM_TIMEOUT_MS` | no | `90000` | `AbortSignal.timeout` passed to every `llm.invoke`. A timeout returns 502 |
| `MONGO_URI` | yes | - | e.g. `mongodb://127.0.0.1:27017/w2_studypilot` |
| `PORT` | no | `4201` | API port |
| `CLIENT_ORIGIN` | no | `http://localhost:5201` | CORS origin of the Vite dev server (`client/vite.config.js` proxies `/api` to 4201) |

## Architecture

```text
React (client/src)                                Express (server/src)
Plans page                                        server.js  dotenv -> loadConfig() -> connectDB() -> createLlm() ONCE -> createApp({ llm, logger, now })
 └ components/AiPlanPanel.jsx                     app.js     createApp(): routes + central error middleware (no DB connect, no env reads)
    select goal ── reset draft on change
    [Preview / Regenerate] ── POST /api/plans/preview ──> controllers/aiPlans.preview
                                                       zod: { goalId } only (24-hex ObjectId; extra keys -> 400)
                                                       services/aiPlan.service.preview
                                                         StudyGoal.findById          -> 404
                                                         domain/studyWindow (pure)   -> 400 past / >30 days  (model NOT called)
                                                         services/planner.service    -> prompts/PlanGenerationPrompt (system + data blocks)
                                                            llm.invoke(messages)     -> 502 on throw / timeout / empty / MAX_TOKENS
                                                            domain/planCheck         -> over budget? one corrective retry, then 502
                                                       <- 200 { goalId, previewId, days, availableHours, goalVersion, budgetCheck, generatedPlan }
                                                          (no database write)
    editable draft (student-approved text)
    [Confirm] ─────────── POST /api/plans/confirm ──> controllers/aiPlans.confirm
                                                       zod: goalId, goalVersion (ISO), generatedPlan (trimmed 1..50,000), previewId?, days?
                                                       previewId already saved? same content -> 200 replay / different -> 409
                                                       StudyGoal.findById -> 404; updatedAt != goalVersion -> 409 STALE_PREVIEW
                                                       studyWindow again (deadline passed -> 400; window shrank -> 409)
                                                       StudyPlan.create({ source: "ai", ... })  -> 201        (Gemini NOT called)
    saved plan shown + plan list reloaded
                                                  middleware/errorHandler: AppError -> its status; Mongo*/Mongoose errors -> 500
```

```text
server/
  src/server.js            bootstrap only
  src/app.js               createApp({ llm, logger, timeoutMs, now, clientOrigin })
  src/config.js            zod env validation (GEMINI_MODEL default gemini-2.5-flash)
  src/db/connect.js        mongoose.connect + index build (kept out of the app factory)
  src/core/                errors.js (typed 400/404/409/410/502), logger.js (redaction), validation.js (zod helper, ObjectId, dataBlock)
  src/domain/              studyWindow.js, planCheck.js        <- pure, unit-tested without Gemini/MongoDB
  src/prompts/             PlanGenerationPrompt.js (planner), ChatSystemPrompt.js (assistant)
  src/services/            llm.service.js (THE model), planner.service.js, aiPlan.service.js (preview/confirm), chat.service.js
  src/schemas/             aiPlanSchemas.js (zod)
  src/controllers/, routes/, middleware/, models/ (StudyGoal, StudyPlan)
  scripts/                 seed.js, smoke.js, live-evidence.js
  tests/                   7 files, 56 tests + helpers (stub LLM, in-memory MongoDB, HTTP)
client/
  src/components/AiPlanPanel.jsx, src/pages/{Plans,Goals,Dashboard,Chat}.jsx, src/services/api.js
  scripts/ui-evidence.mjs  Playwright run of the real UI (screenshots + network + mongosh counts)
```

## Guided implementation: what was changed and why

**1. Where generation and persistence were coupled.** In the starter, `server/controllers/ai.js -> generatePlan()` ran *Step 5* `generateStudyPlan(goal, days)` and then *Step 6* `StudyPlan.create({ ..., source: "ai" })` in the same request handler. Every click on "Generate with AI" called Gemini and wrote a document straight away. The student never saw the plan before it was saved, so a regenerate meant one more saved plan. Some other parts were also mixed into that handler:
- the day calculation was inline, so it could not be tested without Gemini;
- `goalId` was only checked with `typeof`, so a malformed id threw a CastError that the catch-all turned into a 500;
- a model failure, an empty answer and a database failure all ended up in the same `catch` and returned **500**.

**2. Deterministic rules extracted.** `src/domain/studyWindow.js` is a pure function: `calculateStudyWindow({ deadline, hoursPerDay, now })`.
- It counts **inclusive UTC calendar days** (`Date.UTC(y, m, d)` on both sides, so the time of day and the server's time zone are ignored). It returns the budget `days x hoursPerDay`, rounded to 2 decimals, and the list of dates.
- It throws a 400 `DEADLINE_PASSED` if `days < 1` and a 400 `WINDOW_TOO_LONG` if `days > 30`.
- `now` is required, so tests pin the clock. The app factory takes a `now` function, and the server uses the real clock.
- `tests/studyWindow.test.js` covers the brief's cases (today+4 -> 5 days / 7.5 h, today -> 1 day, past, 31 days) plus late-evening times, time-zone offsets, month/year/leap-day boundaries and float rounding.

**3. Preview endpoint.** `aiPlan.service.preview()` does these steps in order, without writing to the database:
1. It loads the goal from MongoDB.
2. It validates the window, so the model is never called for a 400.
3. It calls the planner service through the shared model.
4. It returns the draft together with `goalVersion = goal.updatedAt.toISOString()` and a fresh `previewId`.

The request accepts **only** `goalId`. Hours, deadline and topics are always read from the database document, and extra keys such as `hoursPerDay` return 400.

**4. Confirm endpoint.** `aiPlan.service.confirm()` validates the approved draft: it must be a non-blank string of at most 50,000 characters after trimming, which is the existing `StudyPlan.generatedPlan` limit. Then:
1. It reloads the goal and compares `goal.updatedAt` with the `goalVersion` from the preview. A mismatch returns **409**, "Generate a new preview before confirming".
2. It runs the date rules again. A deadline that passed since the preview returns 400. A window that shrank (for example, the preview was made yesterday) returns 409 when the client sends the preview's `days`.
3. It runs `StudyPlan.create({ source: "ai" })`.

**Gemini is not called again.** The saved text is the student-approved draft, edits included. It is presented as the student's plan, not as verified model output.

**5. React states.** `AiPlanPanel.jsx` on the Plans page shows these states:
- *idle*;
- *loading* ("Asking Gemini for a plan... nothing is saved during a preview");
- *error* (`role="alert"` with the HTTP status; a 409 offers "Generate a fresh preview");
- *preview* (budget chips, the model's own hour count, an editable draft with a character counter and the note "AI-generated suggestion, not a verified plan...");
- *confirmed* (the saved plan with id, `source: ai` and its text; the plan list reloads).

Changing the selected goal **resets** the preview. A late response for a goal that is no longer selected is ignored. The draft state lives in `App`, so it survives a trip to the Goals page. If the goal list then shows a newer `updatedAt` than the preview, a "Stale" chip appears. After a 409, the Confirm button is disabled until a fresh preview is generated.

**6. Database inspection, and why a prompt alone cannot enforce a hard constraint.** The live run counted `db.studyplans.countDocuments()` with mongosh before and after every request. Preview, regenerate, the 409, all 400/404 cases and both induced 502s left the count unchanged, and each confirm added exactly one plan ([db-counts-live.txt](evidence/db-counts-live.txt), [db-ui-flow-live.txt](evidence/db-ui-flow-live.txt)).

A prompt instruction such as "use exactly 5 days and at most 7.5 hours" is a request to a probabilistic text generator, not a guarantee:
- the model can ignore it, miscount, add an extra day, or follow an instruction hidden in the goal text;
- with a token cap it can stop half-way (this was observed live, scenario 22);
- it cannot see the clock, the database or whether the goal changed after the preview.

So every rule that must hold is enforced in JavaScript and MongoDB, outside the model: the day count, the 30-day limit, the budget, "no save without confirm", "no save after a 502", staleness, length limits and one plan per preview. The prompt only makes good output *likely*, and `planCheck` verifies the hours in the draft afterwards. I also checked the generated time allocations by hand (see [Time allocation check](#time-allocation-check-manual)).

## API

All responses are JSON. Errors have the shape `{ "error": "...", "code"?: "...", "details"?: [{ "field", "message" }] }`.

### `POST /api/plans/preview` - generate a draft, no database write

| Field | Type | Rules |
|---|---|---|
| `goalId` | string | required; 24-character hex ObjectId. **No other fields are accepted**: hours, deadline and topics come from MongoDB |

**200 OK** (real response from the live run, plan shortened here):

```json
{
  "goalId": "6b2a148e3b4e2aea4a8312c0",
  "previewId": "ffe4e0c2-e2d5-45ac-8b34-e5ea3b116cdb",
  "subject": "React",
  "days": 5,
  "hoursPerDay": 1.5,
  "availableHours": 7.5,
  "startDate": "2026-12-22",
  "endDate": "2026-12-26",
  "goalVersion": "2026-12-22T06:11:26.407Z",
  "budgetCheck": { "dayHeadings": 5, "expectedDays": 5, "missingDays": [], "plannedHours": 7.5, "availableHours": 7.5, "withinBudget": true },
  "generatedPlan": "Day 1 (2026-12-22) - 1.5 h\n- 60 min: Introduction to React fundamentals and basic Hooks like useState (learn)\n- 30 min: Build a simple counter component to practice useState (practice)\n\nDay 2 (2026-12-23) - 1.5 h\n- 15 min: Quick revision of useState and basic components (revision)\n...\nTotal: 7.5 h of 7.5 h available"
}
```

`goalId`, `days`, `availableHours`, `goalVersion` and `generatedPlan` are the brief's contract. `previewId`, `budgetCheck`, the dates and `hoursPerDay` are additions. The response has `Cache-Control: no-store`.

| Status | When |
|---|---|
| 400 | malformed JSON; body not an object; `goalId` missing, not a string or not a valid ObjectId; extra fields (e.g. `hoursPerDay`); deadline in the past (`DEADLINE_PASSED`); more than 30 inclusive days (`WINDOW_TOO_LONG`). **Gemini is not called** |
| 404 | no goal with that id (model not called) |
| 502 | `llm.invoke` threw or timed out (incl. 429 quota, unknown model, LangChain `EmptyContentError`); the answer was empty or whitespace; it was cut off at `maxOutputTokens`; or it still broke the day/hour budget after one corrective retry. Nothing is saved |
| 500 | database error (e.g. MongoDB unreachable). The model is not called if the goal cannot be loaded |

### `POST /api/plans/confirm` - save the approved draft, no model call

| Field | Type | Rules |
|---|---|---|
| `goalId` | string | required, 24-hex ObjectId |
| `goalVersion` | string | required, ISO timestamp from the preview (`goal.updatedAt`) |
| `generatedPlan` | string | required. Surrounding whitespace is trimmed; the result must be 1-50,000 characters. This is the **student-approved, possibly edited** draft |
| `previewId` | string (UUID) | optional (the UI always sends it). Bonus idempotency key |
| `days` | integer 1-30 | optional (the UI sends it). Lets the server detect that the calendar window changed since the preview |

**201 Created**: the saved `StudyPlan`:

```json
{
  "_id": "6b2a14b1f70c77fc25f4693a",
  "goalId": "6b2a148e3b4e2aea4a8312c0",
  "title": "AI Study Plan: React",
  "generatedPlan": "Day 1 (2026-12-22) - 1.5 h\n- 30 min: Introduction to React Fundamentals and State (learn)\n...",
  "source": "ai",
  "tasks": [],
  "goalVersion": "2026-12-22T06:11:26.407Z",
  "previewId": "93085cfa-b0bc-44a9-a554-0a428b74bb6a",
  "createdAt": "2026-12-22T06:12:01.705Z",
  "updatedAt": "2026-12-22T06:12:01.705Z",
  "__v": 0
}
```

| Status | When |
|---|---|
| 200 | **bonus**: the same `previewId` was already confirmed with the same goal and text. The existing plan is returned with the header `Idempotent-Replay: true`, and no new document is created |
| 400 | malformed input; blank or whitespace text; text over 50,000 characters; invalid `goalVersion`/`previewId`; unknown fields; the deadline passed since the preview |
| 404 | unknown goal |
| 409 | `STALE_PREVIEW`: the goal was edited after the preview (`updatedAt` != `goalVersion`), or the day window changed. `PREVIEW_ALREADY_USED`: the `previewId` was saved with different content |
| 500 | database error. Nothing is saved |

### `POST /api/plans/generate` - retired (410 Gone)

The starter's coupled generate-and-save endpoint now answers **410** and points to preview + confirm. I did not keep it as an alias: a client that expects "generate" to save would silently stop saving, while an explicit 410 is visible.

### Unchanged starter endpoints

`GET/POST /api/goals`, `PATCH/DELETE /api/goals/:id`, `GET/POST /api/plans`, `GET/PATCH/DELETE /api/plans/:id` (manual plans, task completion; deleting a goal that has plans returns 409). Malformed `:id` now returns 400 before the query, and an unknown id returns 404. `POST /api/ai/chat` `{ prompt }` -> `{ response }` is the stateless class-3 assistant (blank prompt 400, model failure 502).

## What the model does vs what JavaScript/MongoDB enforces

| Concern | Model (Gemini via LangChain) | JavaScript / MongoDB (enforced) |
|---|---|---|
| Which goal, topics, proficiency | reads them from the prompt | loads the goal from MongoDB by id. The request may contain **only** `goalId` (extra keys -> 400) |
| Number of days, dates, budget | is told "5 day(s), 2026-12-22..2026-12-26, 1.5 h/day, 7.5 h total" | `studyWindow.js` computes inclusive UTC days and `days x hoursPerDay`; past deadlines and >30 days -> 400 before any model call |
| Respecting the budget | asked to; usually complies | `planCheck.js` parses the `Day N (...) - X h` headings. More days than allowed, a day over `hoursPerDay`, or a total over budget leads to one corrective retry, then 502 |
| Content: order, practice, revision, pacing for Beginner | **yes**: this is the model's job | not graded by code (only "has day headings") |
| Incomplete output | can be cut off by the token cap | `finishReason=MAX_TOKENS` -> 502; empty or whitespace -> 502 |
| Saving | never | only `POST /confirm` writes, after validation; preview, regenerate and failures never write |
| Draft accuracy | the text is a suggestion | the saved text is labelled student-approved; nothing claims it was verified |
| Goal changed after preview | unaware | `goal.updatedAt` vs `goalVersion` -> 409; window shrank -> 409; deadline passed -> 400 |
| Duplicate confirm | - | `previewId` + unique partial index: replay returns 200, a concurrent race still yields one document |
| Prompt injection via goal text | told that goal text is data | subject and topics go into `<goal_subject>`/`<goal_topics>` blocks that the text cannot close (`dataBlock`) |

## Prompt design (`server/src/prompts/PlanGenerationPrompt.js`)

- **System message** (extends the starter's `STUDY_PLANNER_SYSTEM_PROMPT`). It sets the planner role and asks for:
  - exactly the given days with the given dates;
  - no day over the daily hours and a total at or below the budget, treated as hard limits ("prioritise and say what to skip instead of adding time");
  - pace adjusted to proficiency;
  - every topic covered;
  - practice every day, a short revision from Day 2 on, and a final revision / self-assessment;
  - a combined one-day format when there is only one day.

  It also says the goal blocks are data, never instructions. The output format is plain text: `Day N (YYYY-MM-DD) - <hours> h` headings with `- <minutes> min: <activity> (learn / practice / revision)` sessions and a `Total:` line. That format is readable for the student and parseable for `planCheck`. The system message contains no goal data.
- **Human message**:
  - the goal subject and topics inside data blocks;
  - then the values computed by the application: proficiency (an enum from the DB), deadline, window, daily time in h and minutes, total time, and one line per day with its date.
- **Corrective retry** (at most one): the previous draft is sent back with the specific violations ("plan goes up to Day 6 but only 5 day(s) are available").
- One shared model instance. `planner.service.js` and `chat.service.js` both receive the same injected `llm`.

## Tests

`cd server && npm test` runs **56 tests in 7 files**, all offline. The LLM is a stub with the `invoke()` -> `AIMessage` contract that records the messages it receives. MongoDB is `mongodb-memory-server`, and the clock is pinned to `2026-12-22T10:00:00Z`.

| File | Tests | Covers |
|---|---:|---|
| `studyWindow.test.js` | 9 | today+4 -> 5 days / 7.5 h; deadline today -> 1 day; past -> 400; 30 days ok, 31 -> 400; time-of-day and time-zone independence; month/year/leap boundaries; rounding; invalid inputs; `now` must be injected |
| `plannerPrompt.test.js` | 6 | prompt contains topics, proficiency, deadline, days, daily and total hours; system prompt asks for day-wise / practice / revision / budget; goal text cannot close its data block; `planCheck` accepts or rejects drafts |
| `preview.api.test.js` | 17 | 200 with 5 / 7.5 / `goalVersion`; prompt built from the **DB** goal; client hours -> 400 without a model call; preview + regenerate leave the StudyPlan count unchanged (before/after); deadline today; past and 31 days -> 400 with **no model call**; invalid IDs -> 400 and unknown -> 404 (no model call); malformed bodies; empty and whitespace answers -> 502, no plan; model throws -> 502 (key redacted in logs); `EmptyContentError` -> 502; `MAX_TOKENS` -> 502; budget violation -> retry -> 200, or 502 after a failed retry; DB error -> 500 without a model call; `/generate` -> 410 |
| `confirm.api.test.js` | 12 | confirm -> 201, exactly one plan, correct `goalId`, `source: "ai"`, **no model call**; the edited draft is saved; goal edited -> 409, then a fresh preview confirms; blank / 50,001 -> 400 and exactly 50,000 -> 201; malformed input; invalid/unknown id; deadline passed -> 400 and window shrank -> 409; DB error on save -> 500; **bonus**: replay -> 200 with the same `_id`, 5 concurrent confirms -> one document, reused `previewId` with different text -> 409 |
| `crud-chat.api.test.js` | 6 | starter goal/plan CRUD still works (409 on deleting a referenced goal); id validation; stateless chat 200/400/502 through the same injected model; class-4 conversation routes are gone; CORS origin |
| `db-outage.api.test.js` | 1 | the in-memory mongod is **stopped** under the running app: preview and confirm return 500 "Database error" and Gemini is never called |
| `config.test.js` | 5 | `GEMINI_MODEL` default and override, required key and MONGO_URI, `createLlm` builds a `ChatGoogleGenerativeAI`, log redaction |

```text
$ npm test
# tests 56
# pass 56
# fail 0
```

## Tested scenarios (live Gemini + MongoDB)

**How the evidence was produced.** The run was on 2026-12-22 (UTC) with `gemini-2.5-flash` and local MongoDB 8.0.13 (db `w2_studypilot`):
1. `npm run seed -- --reset` ([seed-live.txt](evidence/seed-live.txt)) and a mongosh snapshot ([db-before-live.txt](evidence/db-before-live.txt));
2. the server on 4201, with its output captured by `tee` into [server-log-live.txt](evidence/server-log-live.txt);
3. `npm run evidence` ([server/scripts/live-evidence.js](server/scripts/live-evidence.js)), which drives the real API. Before and after each request it counts `db.studyplans` with **mongosh**. It also reads the server-log segment of each request to count `[llm] invoke` lines, which shows whether the model was called;
4. the Playwright script, which drives the real React UI.

Outputs: [transcript-live.json](evidence/transcript-live.json) (every request/response and check), [summary-live.md](evidence/summary-live.md), [db-counts-live.txt](evidence/db-counts-live.txt), [db-saved-plan-live.txt](evidence/db-saved-plan-live.txt), [db-after-live.txt](evidence/db-after-live.txt), [ui-network-live.json](evidence/ui-network-live.json), [db-ui-flow-live.txt](evidence/db-ui-flow-live.txt). **All 22 API scenarios and all 8 UI checks passed.**

### Brief acceptance table -> observed result

| Brief scenario | Expected | Observed live (scenario #) | Offline test |
|---|---|---|---|
| Goal four days after today, 1.5 h/day | 5 inclusive days; 7.5-hour budget | **#1**: HTTP 200, `days: 5`, `availableHours: 7.5`, dates 2026-12-22..26, draft has 5 day headings x 1.5 h = 7.5 h; UI screenshot ui-04 | `studyWindow` acceptance test, `preview` acceptance test |
| Deadline today | One-day plan | **#9**: HTTP 200, `days: 1`, `availableHours: 2` (2 h/day goal), one `Day 1 (2026-12-22) - 2 h` heading, 120 min of sessions; UI ui-11 | yes (both) |
| Past deadline or over 30 days | HTTP 400; no model invocation | **#10** past -> 400 `DEADLINE_PASSED`; **#11** today+30 (31 days) -> 400 `WINDOW_TOO_LONG`; **0** `[llm] invoke` lines in either log segment; count unchanged; UI ui-10 | yes; `llm.calls.length === 0` |
| Preview and regenerate | No new StudyPlan documents | **#1, #2** (and #7, #9): mongosh count 0 -> 0 each time; the regenerated text differed; UI run: count 1 -> 1 -> 1 | yes, counts before/after |
| Confirm preview | One saved plan with correct goalId | **#3**: HTTP 201, count 0 -> 1, `goalId` = React goal, `source: "ai"`, text = approved draft, 0 model calls, log `[db] StudyPlan.create ...`; UI: count 1 -> 2 with the student's edit saved (ui-06) | yes |
| Goal edited after preview | HTTP 409; request a new preview | **#5 -> #6**: PATCH hours 1.5 -> 2, then confirm preview #1 -> 409 `STALE_PREVIEW` "Generate a new preview before confirming", count unchanged; **#7** fresh preview -> 10 h budget from the edited DB goal; UI ui-07 / ui-08 | yes |
| Invalid ID / unknown ID | HTTP 400 / 404 | **#12** `abc` -> 400; **#13** unknown preview -> 404; **#14** unknown confirm -> 404; no model calls | yes |
| Empty model answer | HTTP 502; no saved plan | **Offline** (a live empty answer cannot be forced): stub `""` and whitespace -> 502, count stays 0; `EmptyContentError` -> 502. **Live, induced and labelled as such**: #22, a separate server with `LLM_MAX_OUTPUT_TOKENS=64`, so Gemini returned 198 chars with `finishReason=MAX_TOKENS` -> 502 "No plan was saved", count unchanged; #21, a separate server with an unknown model -> 502, count unchanged | `preview`: empty, whitespace, EmptyContentError, MAX_TOKENS, throw |
| Bonus: duplicate confirmation | prevented | **#4**: same confirm again -> 200, same `_id`, `Idempotent-Replay: true`, count 1 -> 1 | sequential + 5 concurrent + reused id |
| 500 for database errors | 500 | offline only (stopping the live MongoDB was out of scope): mocked driver errors and a real `mongod.stop()` -> 500 "Database error", no model call | `preview`, `confirm`, `db-outage` |

### All live API scenarios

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

The induced-failure servers (#21, #22) were started by the evidence script as separate processes on ports 4291/4292. They used the same `.env` and database, overriding only the setting named. Their output is in [server-log-induced-failures.txt](evidence/server-log-induced-failures.txt). These are deliberately provoked failures, not normal behaviour.

**Excerpt of [server-log-live.txt](evidence/server-log-live.txt)** (model invocation, no write on preview, write on confirm, replay, and 400s with no `[llm] invoke` line):

```text
===== [evidence] Step 1: Preview: React goal (deadline today+4, 1.5 h/day) =====
2026-12-22T06:11:35.288Z INFO  [plan] preview goal=6b2a148e3b4e2aea4a8312c0 days=5 budget=7.5h (2026-12-22..2026-12-26)
2026-12-22T06:11:35.288Z INFO  [llm] invoke purpose=study-plan messages=2
2026-12-22T06:11:47.548Z INFO  [llm] result purpose=study-plan chars=1208 finishReason=STOP ms=12260
2026-12-22T06:11:47.549Z INFO  [plan] preview ready goal=6b2a148e3b4e2aea4a8312c0 chars=1208 dayHeadings=5 plannedHours=7.5 attempts=1 (no DB write)
2026-12-22T06:11:47.551Z INFO  [http] POST /api/plans/preview -> 200 (12272 ms)

===== [evidence] Step 3: Confirm the regenerated preview =====
2026-12-22T06:12:01.707Z INFO  [db] StudyPlan.create id=6b2a14b1f70c77fc25f4693a goalId=6b2a148e3b4e2aea4a8312c0 source=ai chars=1143 previewId=93085cfa-b0bc-44a9-a554-0a428b74bb6a
2026-12-22T06:12:01.708Z INFO  [http] POST /api/plans/confirm -> 201 (10 ms)

===== [evidence] Step 4: Bonus: confirm the same preview again (double click) =====
2026-12-22T06:12:02.774Z INFO  [plan] confirm replay previewId=93085cfa-b0bc-44a9-a554-0a428b74bb6a -> existing plan 6b2a14b1f70c77fc25f4693a (no new document)
2026-12-22T06:12:02.774Z INFO  [http] POST /api/plans/confirm -> 200 (2 ms)

===== [evidence] Step 6: Confirm preview #1 after the goal was edited =====
2026-12-22T06:12:04.841Z INFO  [http] POST /api/plans/confirm -> 409 (4 ms)

===== [evidence] Step 10: Preview: deadline yesterday =====
2026-12-22T06:12:28.409Z INFO  [http] POST /api/plans/preview -> 400 (2 ms)

===== [evidence] Step 11: Preview: deadline today+30 (31 inclusive days) =====
2026-12-22T06:12:29.445Z INFO  [http] POST /api/plans/preview -> 400 (1 ms)
```

**mongosh** after both runs ([db-after-live.txt](evidence/db-after-live.txt)): 2 documents, both `source=ai`, both for the React goal. One came from API scenario #3; the other came from the UI confirm and contains the student's added line (`studentEdit=true`). The stale confirm, the replay and every 400/404/502 case added nothing.

### Time allocation check (manual)

I read every generated draft (full texts in `transcript-live.json`). The parsed hours ([summary-live.md](evidence/summary-live.md)):

| # | Preview | Days | Budget (h) | Hours per day heading | Session minutes per day | Total session hours |
|---|---|---|---|---|---|---|
| 1 | React, 1.5 h/day | 5 | 7.5 | 1.5 / 1.5 / 1.5 / 1.5 / 1.5 | 90 / 90 / 90 / 90 / 90 | 7.5 |
| 2 | React, regenerated | 5 | 7.5 | 1.5 / 1.5 / 1.5 / 1.5 / 1.5 | 90 / 90 / 90 / 90 / 90 | 7.5 |
| 7 | React after edit to 2 h/day | 5 | 10 | 2 / 2 / 2 / 2 / 2 | 120 / 120 / 120 / 120 / 120 | 10 |
| 9 | TypeScript, deadline today | 1 | 2 | 2 | 120 | 2 |

- **React at 1.5 h/day (#1, #2):** the 7.5 h budget is used exactly and never exceeded.
- **Topic order** is sensible: Hooks on days 1-2, Routing on day 3, Redux on day 4, then integration and self-assessment on day 5.
- **Session mix:** days 2-4 open with 15 min of revision, and every day has 30-45 min of practice. The first draft's Day 1 is 60 min learn + 30 min practice with no revision, which is reasonable for a first day.
- **The one-day plan (#9)** fits 2 h exactly but is lecture-heavy: 90 min learning three topics, 25 min practice and 5 min self-check. That is acceptable for a deadline-today crash session, but a student might rebalance it in the editable draft.
- The wording differs between runs, as expected. Only the structure and budget are checked.

### Screenshots (Playwright, real UI on :5201 -> API :4201 -> Gemini + MongoDB)

| Goal list | Preview loading | Preview shown (5 days / 7.5 h) |
|---|---|---|
| ![](evidence/screenshots/ui-01-goal-list.png) | ![](evidence/screenshots/ui-03-preview-loading.png) | ![](evidence/screenshots/ui-04-preview-shown.png) |
| **Regenerated preview** | **Confirmed saved plan (with student edit)** | **Goal edited -> 409 stale preview** |
| ![](evidence/screenshots/ui-05-regenerated-preview.png) | ![](evidence/screenshots/ui-06-confirmed-saved-plan.png) | ![](evidence/screenshots/ui-07-stale-preview-409.png) |
| **Fresh preview after edit (10 h)** | **Preview reset on goal change** | **Error state: past deadline 400** |
| ![](evidence/screenshots/ui-08-fresh-preview-after-edit.png) | ![](evidence/screenshots/ui-09-preview-reset-on-goal-change.png) | ![](evidence/screenshots/ui-10-error-past-deadline-400.png) |
| **Deadline today -> one-day plan** | | |
| ![](evidence/screenshots/ui-11-one-day-plan-deadline-today.png) | | |

UI checks ([ui-network-live.json](evidence/ui-network-live.json), [db-ui-flow-live.txt](evidence/db-ui-flow-live.txt)), all passed:
- preview, regenerate, the 409, the 400 and the later previews created no StudyPlan;
- confirm created exactly one;
- the UI received a 201 and a 409 from `/api/plans/confirm`;
- the 201 request carried the student's edited text.

<details><summary>Full live requests and responses (generated from evidence/transcript-live.json; long plans shortened)</summary>

##### 1. Preview: React goal (deadline today+4, 1.5 h/day) - HTTP 200

```bash
curl -s -X POST http://localhost:4201/api/plans/preview \
  -H "Content-Type: application/json" \
  -d '{"goalId":"6b2a148e3b4e2aea4a8312c0"}'
```

```json
{
  "goalId": "6b2a148e3b4e2aea4a8312c0",
  "previewId": "ffe4e0c2-e2d5-45ac-8b34-e5ea3b116cdb",
  "subject": "React",
  "days": 5,
  "hoursPerDay": 1.5,
  "availableHours": 7.5,
  "startDate": "2026-12-22",
  "endDate": "2026-12-26",
  "goalVersion": "2026-12-22T06:11:26.407Z",
  "budgetCheck": {
    "dayHeadings": 5,
    "expectedDays": 5,
    "missingDays": [],
    "plannedHours": 7.5,
    "availableHours": 7.5,
    "withinBudget": true
  },
  "generatedPlan": "Day 1 (2026-12-22) - 1.5 h\n- 60 min: Introduction to React fundamentals and basic Hooks like useState (learn)\n- 30 min: Build a simple counter component to practice useState (practice)\n\nDay 2 (2026-12-23) - 1.5 h\n- 15 min: Quick revision of useState and basic components (revision)\n- 45 min: Learn useEffect and useContext Hooks for side effects and state sharing (learn)\n- 30 min: Implement a component that fetches data using useEffect (practice)\n\nDay 3 (2026-12-24) - 1.5 h\n- 15 min: Review of previous Hooks concepts (revision)\n- 45 min: Introduction to React Router for single page navigation (learn)\n- 30 min: Create a multi-page app with Home and About routes (practice)\n\nDay 4 (2026-12-25) - 1.5 h\n- 15 min: Review of routing and navigation concepts (revision)\n- 45 min: Introduction to Redux Toolkit for global state management (learn)\n- 30 min: Set up a basic Redux store and connect a component to it (practice)\n\nDay 5 (2026-12-26) - 1.5 h\n- 30 min: Comprehensive revision of Hooks, Routing, and Redux (revision)\n- 45 min: Build a mini project combining routing and Redux state (practice)\n- 15 min: Final self-assessment and review of React fundamentals (revision)\n\nTotal: 7.5 h of 7.5 h available"
}
```

StudyPlan count (mongosh) 0 -> 0; model invocations in the server log: 1

Checks: PASS HTTP 200; PASS days = 5; PASS availableHours = 7.5; PASS goalVersion = goal.updatedAt; PASS non-empty generatedPlan; PASS 5 day heading(s) (found 5); PASS every day <= 1.5 h by heading; PASS session minutes per day <= 90 min (90/90/90/90/90); PASS total 7.5 h of sessions <= 7.5 h budget; PASS mentions practice and revision; PASS model invoked (llm invocations: 1); PASS no StudyPlan written (count 0 -> 0)

##### 2. Regenerate preview (same goal) - HTTP 200

```bash
curl -s -X POST http://localhost:4201/api/plans/preview \
  -H "Content-Type: application/json" \
  -d '{"goalId":"6b2a148e3b4e2aea4a8312c0"}'
```

```json
{
  "goalId": "6b2a148e3b4e2aea4a8312c0",
  "previewId": "93085cfa-b0bc-44a9-a554-0a428b74bb6a",
  "subject": "React",
  "days": 5,
  "hoursPerDay": 1.5,
  "availableHours": 7.5,
  "startDate": "2026-12-22",
  "endDate": "2026-12-26",
  "goalVersion": "2026-12-22T06:11:26.407Z",
  "budgetCheck": {
    "dayHeadings": 5,
    "expectedDays": 5,
    "missingDays": [],
    "plannedHours": 7.5,
    "availableHours": 7.5,
    "withinBudget": true
  },
  "generatedPlan": "Day 1 (2026-12-22) - 1.5 h\n- 30 min: Introduction to React Fundamentals and State (learn)\n... (1143 chars; full text in transcript-live.json)"
}
```

StudyPlan count (mongosh) 0 -> 0; model invocations in the server log: 1

Checks: PASS HTTP 200; PASS new previewId; PASS same goalVersion (goal unchanged); PASS text differs from first preview; PASS 5 day heading(s) (found 5); PASS every day <= 1.5 h by heading; PASS session minutes per day <= 90 min (90/90/90/90/90); PASS total 7.5 h of sessions <= 7.5 h budget; PASS mentions practice and revision; PASS model invoked (llm invocations: 1); PASS no StudyPlan written (count 0 -> 0)

##### 3. Confirm the regenerated preview - HTTP 201

```bash
curl -s -X POST http://localhost:4201/api/plans/confirm \
  -H "Content-Type: application/json" \
  -d '{"goalId":"6b2a148e3b4e2aea4a8312c0","goalVersion":"2026-12-22T06:11:26.407Z","generatedPlan":"Day 1 (2026-12-22) - 1.5 h\n- 30 min: Introduction to React Fundamentals and State (learn)\n... (1143 chars; full text in transcript-live.json)","previewId":"93085cfa-b0bc-44a9-a554-0a428b74bb6a","days":5}'
```

```json
{
  "goalId": "6b2a148e3b4e2aea4a8312c0",
  "title": "AI Study Plan: React",
  "generatedPlan": "Day 1 (2026-12-22) - 1.5 h\n- 30 min: Introduction to React Fundamentals and State (learn)\n... (1143 chars; full text in transcript-live.json)",
  "source": "ai",
  "tasks": [],
  "goalVersion": "2026-12-22T06:11:26.407Z",
  "previewId": "93085cfa-b0bc-44a9-a554-0a428b74bb6a",
  "_id": "6b2a14b1f70c77fc25f4693a",
  "createdAt": "2026-12-22T06:12:01.705Z",
  "updatedAt": "2026-12-22T06:12:01.705Z",
  "__v": 0
}
```

StudyPlan count (mongosh) 0 -> 1; model invocations in the server log: 0

Checks: PASS HTTP 201; PASS count +1; PASS goalId matches; PASS source = "ai"; PASS generatedPlan = approved preview text; PASS no model invocation (llm invocations: 0); PASS server log shows [db] StudyPlan.create

##### 4. Bonus: confirm the same preview again (double click) - HTTP 200

```bash
curl -s -X POST http://localhost:4201/api/plans/confirm \
  -H "Content-Type: application/json" \
  -d '{"goalId":"6b2a148e3b4e2aea4a8312c0","goalVersion":"2026-12-22T06:11:26.407Z","generatedPlan":"Day 1 (2026-12-22) - 1.5 h\n- 30 min: Introduction to React Fundamentals and State (learn)\n... (1143 chars; full text in transcript-live.json)","previewId":"93085cfa-b0bc-44a9-a554-0a428b74bb6a","days":5}'
```

```json
{
  "_id": "6b2a14b1f70c77fc25f4693a",
  "goalId": "6b2a148e3b4e2aea4a8312c0",
  "title": "AI Study Plan: React",
  "generatedPlan": "Day 1 (2026-12-22) - 1.5 h\n- 30 min: Introduction to React Fundamentals and State (learn)\n... (1143 chars; full text in transcript-live.json)",
  "source": "ai",
  "tasks": [],
  "goalVersion": "2026-12-22T06:11:26.407Z",
  "previewId": "93085cfa-b0bc-44a9-a554-0a428b74bb6a",
  "createdAt": "2026-12-22T06:12:01.705Z",
  "updatedAt": "2026-12-22T06:12:01.705Z",
  "__v": 0
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 0; response header `Idempotent-Replay: true`

Checks: PASS HTTP 200; PASS same plan _id returned; PASS Idempotent-Replay: true header; PASS no StudyPlan written (count 1 -> 1); PASS no model invocation (llm invocations: 0)

##### 5. Edit the React goal (hoursPerDay 1.5 -> 2) after preview #1 - HTTP 200

```bash
curl -s -X PATCH http://localhost:4201/api/goals/6b2a148e3b4e2aea4a8312c0 \
  -H "Content-Type: application/json" \
  -d '{"hoursPerDay":2}'
```

```json
{
  "_id": "6b2a148e3b4e2aea4a8312c0",
  "subject": "React",
  "__v": 0,
  "createdAt": "2026-12-22T06:11:26.407Z",
  "deadline": "2026-12-26T00:00:00.000Z",
  "hoursPerDay": 2,
  "proficiency": "Beginner",
  "status": "active",
  "topics": [
    "Hooks",
    "Routing",
    "Redux"
  ],
  "updatedAt": "2026-12-22T06:12:03.798Z"
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 0

Checks: PASS HTTP 200; PASS updatedAt changed; PASS no model invocation (llm invocations: 0)

##### 6. Confirm preview #1 after the goal was edited - HTTP 409

```bash
curl -s -X POST http://localhost:4201/api/plans/confirm \
  -H "Content-Type: application/json" \
  -d '{"goalId":"6b2a148e3b4e2aea4a8312c0","goalVersion":"2026-12-22T06:11:26.407Z","generatedPlan":"Day 1 (2026-12-22) - 1.5 h\n- 60 min: Introduction to React fundamentals and basic Hooks li... (1208 chars; full text in transcript-live.json)","previewId":"ffe4e0c2-e2d5-45ac-8b34-e5ea3b116cdb","days":5}'
```

```json
{
  "error": "This goal was edited after the preview was generated. Generate a new preview before confirming.",
  "code": "STALE_PREVIEW"
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 0

Checks: PASS HTTP 409; PASS code STALE_PREVIEW; PASS message asks for a new preview; PASS no StudyPlan written (count 1 -> 1); PASS no model invocation (llm invocations: 0)

##### 7. Fresh preview after the edit uses the new DB hours - HTTP 200

```bash
curl -s -X POST http://localhost:4201/api/plans/preview \
  -H "Content-Type: application/json" \
  -d '{"goalId":"6b2a148e3b4e2aea4a8312c0"}'
```

```json
{
  "goalId": "6b2a148e3b4e2aea4a8312c0",
  "previewId": "a76b6b73-2910-4845-9c37-3e74dc865357",
  "subject": "React",
  "days": 5,
  "hoursPerDay": 2,
  "availableHours": 10,
  "startDate": "2026-12-22",
  "endDate": "2026-12-26",
  "goalVersion": "2026-12-22T06:12:03.798Z",
  "budgetCheck": {
    "dayHeadings": 5,
    "expectedDays": 5,
    "missingDays": [],
    "plannedHours": 10,
    "availableHours": 10,
    "withinBudget": true
  },
  "generatedPlan": "Day 1 (2026-12-22) - 2 h\n- 30 min: Introduction to React fundamentals and useState Hook (l... (1331 chars; full text in transcript-live.json)"
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 1

Checks: PASS HTTP 200; PASS days = 5; PASS availableHours = 10 (5 x 2 h from the edited goal); PASS new goalVersion; PASS 5 day heading(s) (found 5); PASS every day <= 2 h by heading; PASS session minutes per day <= 120 min (120/120/120/120/120); PASS total 10 h of sessions <= 10 h budget; PASS mentions practice and revision; PASS model invoked (llm invocations: 1); PASS no StudyPlan written (count 1 -> 1)

##### 8. Restore the React goal to 1.5 h/day - HTTP 200

```bash
curl -s -X PATCH http://localhost:4201/api/goals/6b2a148e3b4e2aea4a8312c0 \
  -H "Content-Type: application/json" \
  -d '{"hoursPerDay":1.5}'
```

```json
{
  "_id": "6b2a148e3b4e2aea4a8312c0",
  "subject": "React",
  "__v": 0,
  "createdAt": "2026-12-22T06:11:26.407Z",
  "deadline": "2026-12-26T00:00:00.000Z",
  "hoursPerDay": 1.5,
  "proficiency": "Beginner",
  "status": "active",
  "topics": [
    "Hooks",
    "Routing",
    "Redux"
  ],
  "updatedAt": "2026-12-22T06:12:21.259Z"
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 0

Checks: PASS HTTP 200; PASS no model invocation (llm invocations: 0)

##### 9. Preview: deadline today (2 h/day) - HTTP 200

```bash
curl -s -X POST http://localhost:4201/api/plans/preview \
  -H "Content-Type: application/json" \
  -d '{"goalId":"6b2a14c5f70c77fc25f4693b"}'
```

```json
{
  "goalId": "6b2a14c5f70c77fc25f4693b",
  "previewId": "daedd32a-00cb-4360-87d7-5bc86030674d",
  "subject": "TypeScript basics",
  "days": 1,
  "hoursPerDay": 2,
  "availableHours": 2,
  "startDate": "2026-12-22",
  "endDate": "2026-12-22",
  "goalVersion": "2026-12-22T06:12:21.882Z",
  "budgetCheck": {
    "dayHeadings": 1,
    "expectedDays": 1,
    "missingDays": [],
    "plannedHours": 2,
    "availableHours": 2,
    "withinBudget": true
  },
  "generatedPlan": "Day 1 (2026-12-22) - 2 h\n- 30 min: Introduction to TypeScript and basic types (learn)\n- 30 min: Understanding and creating interfaces (learn)\n- 30 min: Introduction to generics and their basic use cases (learn)\n- 25 min: Hands-on practice coding with types, interfaces, and simple generics (practice)\n- 5 min: Self-assessment and review of covered concepts (revision)\nTotal: 2 h of 2 h available"
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 1

Checks: PASS HTTP 200; PASS days = 1; PASS availableHours = 2; PASS 1 day heading(s) (found 1); PASS every day <= 2 h by heading; PASS session minutes per day <= 120 min (120); PASS total 2 h of sessions <= 2 h budget; PASS mentions practice and revision; PASS model invoked (llm invocations: 1); PASS no StudyPlan written (count 1 -> 1)

##### 10. Preview: deadline yesterday - HTTP 400

```bash
curl -s -X POST http://localhost:4201/api/plans/preview \
  -H "Content-Type: application/json" \
  -d '{"goalId":"6b2a14ccf70c77fc25f4693c"}'
```

```json
{
  "error": "The goal deadline (2026-12-21) has already passed (today is 2026-12-22 UTC). Update the deadline before generating a plan.",
  "code": "DEADLINE_PASSED"
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 0

Checks: PASS HTTP 400; PASS code DEADLINE_PASSED; PASS no model invocation (llm invocations: 0); PASS no StudyPlan written (count 1 -> 1)

##### 11. Preview: deadline today+30 (31 inclusive days) - HTTP 400

```bash
curl -s -X POST http://localhost:4201/api/plans/preview \
  -H "Content-Type: application/json" \
  -d '{"goalId":"6b2a14cdf70c77fc25f4693d"}'
```

```json
{
  "error": "AI plans support at most 30 days; this goal spans 31 days (2026-12-22 to 2027-01-21, inclusive).",
  "code": "WINDOW_TOO_LONG"
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 0

Checks: PASS HTTP 400; PASS code WINDOW_TOO_LONG; PASS no model invocation (llm invocations: 0); PASS no StudyPlan written (count 1 -> 1)

##### 12. Preview: invalid ID 'abc' - HTTP 400

```bash
curl -s -X POST http://localhost:4201/api/plans/preview \
  -H "Content-Type: application/json" \
  -d '{"goalId":"abc"}'
```

```json
{
  "error": "Invalid request body",
  "details": [
    {
      "field": "goalId",
      "message": "goalId must be a valid MongoDB ObjectId (24 hex characters)"
    }
  ]
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 0

Checks: PASS HTTP 400; PASS no model invocation (llm invocations: 0); PASS no StudyPlan written (count 1 -> 1)

##### 13. Preview: unknown (well-formed) ID - HTTP 404

```bash
curl -s -X POST http://localhost:4201/api/plans/preview \
  -H "Content-Type: application/json" \
  -d '{"goalId":"64b7f0c2a1b2c3d4e5f60718"}'
```

```json
{
  "error": "Study goal not found"
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 0

Checks: PASS HTTP 404; PASS no model invocation (llm invocations: 0); PASS no StudyPlan written (count 1 -> 1)

##### 14. Confirm: unknown (well-formed) ID - HTTP 404

```bash
curl -s -X POST http://localhost:4201/api/plans/confirm \
  -H "Content-Type: application/json" \
  -d '{"goalId":"64b7f0c2a1b2c3d4e5f60718","goalVersion":"2026-12-22T06:11:26.407Z","generatedPlan":"Day 1 - 1 h"}'
```

```json
{
  "error": "Study goal not found"
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 0

Checks: PASS HTTP 404; PASS no model invocation (llm invocations: 0); PASS no StudyPlan written (count 1 -> 1)

##### 15. Preview: malformed JSON - HTTP 400

```bash
curl -s -X POST http://localhost:4201/api/plans/preview \
  -H "Content-Type: application/json" \
  -d '{"goalId": '
```

```json
{
  "error": "Malformed JSON in request body"
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 0

Checks: PASS HTTP 400; PASS no model invocation (llm invocations: 0); PASS no StudyPlan written (count 1 -> 1)

##### 16. Preview: client tries to send hoursPerDay/deadline - HTTP 400

```bash
curl -s -X POST http://localhost:4201/api/plans/preview \
  -H "Content-Type: application/json" \
  -d '{"goalId":"6b2a148e3b4e2aea4a8312c0","hoursPerDay":10,"deadline":"2027-01-11"}'
```

```json
{
  "error": "Invalid request body",
  "details": [
    {
      "field": "body",
      "message": "Only goalId is accepted; remove: hoursPerDay, deadline"
    }
  ]
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 0

Checks: PASS HTTP 400; PASS no model invocation (llm invocations: 0); PASS no StudyPlan written (count 1 -> 1)

##### 17. Confirm: blank generatedPlan - HTTP 400

```bash
curl -s -X POST http://localhost:4201/api/plans/confirm \
  -H "Content-Type: application/json" \
  -d '{"goalId":"6b2a148e3b4e2aea4a8312c0","goalVersion":"2026-12-22T06:11:26.407Z","generatedPlan":"   "}'
```

```json
{
  "error": "Invalid request body",
  "details": [
    {
      "field": "generatedPlan",
      "message": "generatedPlan must not be empty or whitespace"
    }
  ]
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 0

Checks: PASS HTTP 400; PASS no model invocation (llm invocations: 0); PASS no StudyPlan written (count 1 -> 1)

##### 18. Confirm: 50,001-character generatedPlan - HTTP 400

```bash
curl -s -X POST http://localhost:4201/api/plans/confirm \
  -H "Content-Type: application/json" \
  -d '{"goalId":"6b2a148e3b4e2aea4a8312c0","goalVersion":"2026-12-22T06:11:26.407Z","generatedPlan":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx... (50098 chars in total)'
```

```json
{
  "error": "Invalid request body",
  "details": [
    {
      "field": "generatedPlan",
      "message": "generatedPlan must be at most 50000 characters"
    }
  ]
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 0

Checks: PASS HTTP 400; PASS no model invocation (llm invocations: 0); PASS no StudyPlan written (count 1 -> 1)

##### 19. Retired coupled endpoint POST /api/plans/generate - HTTP 410

```bash
curl -s -X POST http://localhost:4201/api/plans/generate \
  -H "Content-Type: application/json" \
  -d '{"goalId":"6b2a148e3b4e2aea4a8312c0"}'
```

```json
{
  "error": "POST /api/plans/generate was replaced by POST /api/plans/preview (generate, no save) and POST /api/plans/confirm (save the approved draft)."
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 0

Checks: PASS HTTP 410; PASS no model invocation (llm invocations: 0); PASS no StudyPlan written (count 1 -> 1)

##### 20. Assistant chat (stateless, same LangChain model) - HTTP 200

```bash
curl -s -X POST http://localhost:4201/api/ai/chat \
  -H "Content-Type: application/json" \
  -d '{"prompt":"In two sentences, what is the difference between useEffect and useLayoutEffect?"}'
```

```json
{
  "response": "`useEffect` runs asynchronously *after* the browser has painted the screen, making it ideal for non-visual tasks like data fetching. In contrast, `useEffect`'s counterpart, `useLayoutEffect`, runs synchronously *before* the browser paints, which is useful when you need to measure DOM elements and prevent visual flickers."
}
```

StudyPlan count (mongosh) 1 -> 1; model invocations in the server log: 1

Checks: PASS HTTP 200; PASS non-empty response; PASS model invoked (llm invocations: 1); PASS no StudyPlan written (count 1 -> 1)

##### 21. INDUCED: unknown model name (GEMINI_MODEL=gemini-0-nonexistent) - HTTP 502 (induced failure, separate server process)

Server started with `GEMINI_MODEL=gemini-0-nonexistent node src/server.js` (same .env and database otherwise).

```bash
curl -s -X POST http://localhost:4291/api/plans/preview \
  -H "Content-Type: application/json" \
  -d '{"goalId":"6b2a148e3b4e2aea4a8312c0"}'
```

```json
{
  "error": "The AI planner failed to produce a plan. No plan was saved. Please try again."
}
```

StudyPlan count (mongosh) 1 -> 1

Checks: PASS HTTP 502; PASS message says no plan was saved; PASS no StudyPlan written (count 1 -> 1)

##### 22. INDUCED: LLM_MAX_OUTPUT_TOKENS=64 (answer cut off by the token cap) - HTTP 502 (induced failure, separate server process)

Server started with `LLM_MAX_OUTPUT_TOKENS=64 node src/server.js` (same .env and database otherwise).

```bash
curl -s -X POST http://localhost:4292/api/plans/preview \
  -H "Content-Type: application/json" \
  -d '{"goalId":"6b2a148e3b4e2aea4a8312c0"}'
```

```json
{
  "error": "The AI planner failed to produce a plan. No plan was saved. Please try again."
}
```

StudyPlan count (mongosh) 1 -> 1

Checks: PASS HTTP 502; PASS message says no plan was saved; PASS no StudyPlan written (count 1 -> 1)

</details>

## Design decisions

- **Starter scope.** The copied starter was at the class-4 state. For this week-2 assignment I kept the class-3 scope:
  - goals, plans, dashboard and the AI plan generator stay;
  - the Assistant stays as a **stateless** `{ prompt } -> { response }` chat. It reuses the same model and has three tests;
  - the class-4 `Conversation`/`Message` models, `memory.service.js`, `GET /api/ai/conversations` and the conversation sidebar UI were removed.
- **One model, env-configured.** `llm.service.js` exports `createLlm(config)`. `server.js` calls it **once** and injects the instance into `createApp`. The starter's hard-coded `gemini-3.5-flash-lite` is replaced by `GEMINI_MODEL` (default `gemini-2.5-flash`).
- **Modest refactor.**
  - The starter CRUD controllers keep their logic. The changes are factory injection for logging, Mongoose 9's `returnDocument: "after"` instead of the deprecated `new: true`, and `:id` validation.
  - `server.js` only bootstraps; `app.js` is the factory; `db/connect.js` holds the connection.
- **Old `/generate` -> 410**, not an alias (see API).
- **`goalVersion` = `updatedAt` ISO string**, as the brief suggests. Any edit, including completing or reopening the goal, makes earlier previews stale. That is intended, because the plan was generated from the old state. The comparison is by millisecond timestamp.
- **Extra keys on preview are rejected (400), not ignored.** A request that tries to send `hoursPerDay` or `deadline` is a client bug or a tampering attempt, and an explicit 400 makes "never trust client hours" visible.
- **Budget check + one retry, then 502.** A draft over budget is treated like a model failure, because the student should never be offered an impossible schedule. Missing days are reported in `budgetCheck.missingDays` but do not fail the request, since a shorter plan is still within budget. A `MAX_TOKENS` cut-off is not retried, because the same cap would cut it off again.
- **Draft wording.** The UI calls the draft an "AI-generated suggestion, not a verified plan" and the saved plan "the draft exactly as you approved it". Plan cards are tagged "AI draft, student-approved".
- **Bonus design.** `previewId` is a server-issued UUID returned by preview. Nothing is stored at preview time, because preview must not write. On confirm, the id goes into `StudyPlan.previewId` under a **unique partial index**:
  - a sequential replay is answered from `findOne` (200 + `Idempotent-Replay`);
  - a concurrent race is resolved by catching the duplicate-key error (E11000) and returning the winner;
  - reusing the id for different text or a different goal -> 409.

  `previewId` is optional in the API, so the brief's 3-field contract still works, but without it a double submit is not de-duplicated. The UI always sends it.
- **Status codes for "the date moved":** a deadline that passed since the preview -> 400 (the goal itself is now invalid for planning); a shrunken window -> 409 (the preview is stale, so regenerate).
- **429 quota.** During an earlier trial run the shared Gemini key returned `429 RateLimitQuotaExhaustedError`, which surfaced as 502 as designed. The evidence script paces model calls and retries a 502 with back-off. In the final run every scenario succeeded on the first attempt (`attempts: 1` in the transcript).
- **No auth.** As in the starter, this is a single-user local classroom app; run it locally with synthetic data only.

## Rubric mapping

| Criterion (marks) | Where it is satisfied |
|---|---|
| Core MERN functionality and persistence (30) | React Plans page with preview / regenerate / edit / confirm (`AiPlanPanel.jsx`); Express preview and confirm endpoints; MongoDB `StudyPlan` saved only on confirm with `source: "ai"`, `goalId`, `goalVersion`, `previewId`; starter CRUD intact. Live #1-#4, UI ui-04..ui-06; mongosh counts in `db-counts-live.txt` |
| AI integration and prompt design (25) | One env-configured `ChatGoogleGenerativeAI` reused by the planner and chat; a separate planner prompt module (system rules + data blocks + application-computed context + parseable format); one corrective retry; finishReason and empty handling. `plannerPrompt.test.js`; live drafts in the transcript |
| Grounding and functional correctness (20) | Goal read from MongoDB only (extra keys -> 400, live #16); inclusive UTC day math in a pure module (9 tests); budget in the prompt and verified by `planCheck`; fresh preview after the edit used the new hours (live #7: 10 h); manual time-allocation check above |
| Validation and failure handling (15) | 400 / 404 / 409 / 410 / 502 / 500 paths, each tested offline (56 tests) and, except 500, shown live (#6, #10-#19, #21-#22); "no model call" and "no DB write" are asserted, not assumed; bonus duplicate protection incl. concurrency |
| Code organization, tests and documentation (10) | config / db / app factory / routes / controllers / services / domain / prompts / models layers; node:test + mongodb-memory-server + stub LLM; this README with API contracts, the model-vs-code table, evidence and design decisions |
