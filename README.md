# AI Engineering - Course Assignments

Submission repository for the AI Engineering L&D course (Batch 2028-B). Every assignment of every published week is in its own numbered folder, as the course asks ("keep each week's work in your existing submission repository with clear folders or labeled milestones").

| Week | Topics | Assignments | Status |
|---|---|---|---|
| [Week 1](#week-1---gemini-sdk-langchain-tavily-custom-tools-and-agents) | Gemini SDK, LangChain, Tavily, custom tools and AI agents | 6 Express backends | Complete |
| [Week 2](#week-2---full-stack-ai-applications-with-mongodb) | Full-stack AI applications, dynamic prompts, MongoDB persistence and AI workflows | 3 MERN apps | Complete |
| [Week 3](#week-3---conversation-memory) | Stateless LLMs, conversation IDs, in-memory history, React chat state and persistent MongoDB memory | 3 milestones | Complete |

Each assignment folder is self-contained:
- `package.json` + lockfile (per `server/` and `client/` for the full-stack apps);
- `.gitignore` and `.env.example` (real `.env` files are never committed);
- a README with the problem, setup, environment variables, API contracts, design decisions, an acceptance-test results table and a rubric mapping;
- offline tests (`npm test`; the model is replaced by a stub, MongoDB by `mongodb-memory-server`, so no key, network or database is needed);
- an `evidence/` folder with real output captured against live Gemini (and the local MongoDB for weeks 2-3): transcripts, server logs, `mongosh` snapshots and screenshots.

## All assignments at a glance

| Week | # | Assignment | Primary concept | Tests | Live evidence |
|---|---|---|---|---:|---|
| 1 | 01 | [AI Customer Support Assistant](week-1/01-customer-support/) | Native Gemini SDK (`@google/genai`) | 25 | 12 requests |
| 1 | 02 | [AI Interview Feedback System](week-1/02-interview-evaluator/) | LangChain `ChatGoogle` + `llm.invoke()` | 35 | 11 requests, 25/25 fact checks |
| 1 | 03 | [AI Career Research Assistant](week-1/03-career-research/) | `createAgent` + Tavily search | 53 | 8 requests + search-failure run, 41/41 checks |
| 1 | 04 | [AI University Helpdesk Agent](week-1/04-university-helpdesk/) | One custom tool (`tool()` + Zod) | 28 | 12 requests |
| 1 | 05 | [AI Smart Expense Assistant](week-1/05-expense-assistant/) | Four custom tools (+ bonus write tool) | 33 | 14 requests |
| 1 | 06 | [AI Shopping Advisor](week-1/06-shopping-advisor/) | Internal tools + Tavily (+ bonus bundle tool) | 55 | 11 requests, 25/25 checks |
| 2 | 01 | [Personalized AI Study Plan Generator](week-2/01-personalized-study-plan/) | StudyPilot extension: dynamic prompt, preview, confirm, 409 stale preview | 56 | 22 API scenarios + 8 UI checks, 11 screenshots |
| 2 | 02 | [AI Interview Preparation Workspace](week-2/02-ai-interview-preparation/) | Separate interviewer/evaluator prompts over saved profiles | 99 | 33 API steps (85 checks), 15 screenshots |
| 2 | 03 | [AI Project Submission Review Dashboard](week-2/03-ai-project-reviewer/) | Rubric-grounded drafts + explicit human approval | 84 | 21 API scenarios + 17 UI checks, 12 screenshots |
| 3 | 01 | [Memory-Enabled Coding Tutor](week-3/01-memory-enabled-tutor/) | Stateless -> shared array -> `Map` keyed by conversation ID | 53 | 29 steps across 5 server processes (incl. a real restart) |
| 3 | 02 | [Multi-Conversation AI Chat UI](week-3/02-multi-chat-frontend/) | `crypto.randomUUID()`, keyed React chat state, reply routing | 23 | 9 Playwright steps with captured request bodies, 11 screenshots |
| 3 | 03 | [Persistent AI Conversation History](week-3/03-persistent-conversation-memory/) | Mongoose `Conversation`/`Message`, upsert, history API | 39 + 33 | 22 server steps + 5 UI steps, 8 `mongosh` snapshots |

Total: 616 offline tests, all passing. All live evidence was produced with `gemini-2.5-flash`.

Every bonus challenge is implemented and marked **bonus** in the READMEs:
- W1-02 reference answer; W1-03 `weeksAvailable`; W1-05 `add_expense` with code-enforced authorization; W1-06 `calculate_bundle_price`;
- W2-01 idempotent confirmation (preview id); W2-02 conceptual vs coding rubric selector; W2-03 extra comparison drafts that never overwrite an approved review;
- W3-01 dependency-free memory-service unit tests; W3-02 local delete plus server-memory clear; W3-03 the React chat list reopens saved chats after a browser refresh.

## Common setup

Requirements: Node.js 20 or newer (developed on Node 22), a Gemini API key, a Tavily API key for W1-03 and W1-06, and MongoDB for W2-01..03 and W3-03.

MongoDB (any URI works; the evidence used a local MongoDB 8.0 Community server):

```bash
brew tap mongodb/brew && brew install mongodb-community && brew services start mongodb-community
# then MONGO_URI=mongodb://127.0.0.1:27017/<db name from the project's .env.example>
```

Week 1 (single backend per folder):

```bash
cd week-1/<assignment-folder>
npm install
cp .env.example .env     # fill in the keys; .env is git-ignored
npm start                # ports 4101-4106
npm test                 # offline tests: no keys or network needed
```

Weeks 2 and 3 (server + React client):

```bash
cd week-N/<assignment-folder>/server
npm install && cp .env.example .env    # set GEMINI_API_KEY (and MONGO_URI if needed)
npm run seed                           # where provided: synthetic starter data
npm start                              # API ports 42xx / 43xx
npm test                               # offline
cd ../client && npm install && npm run dev   # Vite dev server proxies /api to the API
```

W3-02 is a client-only milestone: start the W3-01 backend (`MEMORY_MODE=map`, port 4301) first.

| Variable | Used by | Notes |
|---|---|---|
| `GEMINI_API_KEY` | all | Validated at startup; never logged (loggers redact key-shaped strings) |
| `GEMINI_MODEL` | all | Default `gemini-2.5-flash` (the model used for all live evidence) |
| `TAVILY_API_KEY` | W1-03, W1-06 | Required by those two apps only |
| `MONGO_URI` | W2-01..03, W3-03 | Local MongoDB database per app |
| `PORT` | all | Defaults: W1 4101-4106, W2 4201-4203, W3 4301 / 4303 |
| `MEMORY_MODE` | W3-01 | `stateless`, `array` or `map` (the three milestones of the brief) |

## Week 1 - Gemini SDK, LangChain, Tavily, custom tools and agents

Six independent Node.js + Express backends covering classes 1 and 2. No frontend, database, RAG, memory or LangGraph APIs are used (LangGraph is only an internal dependency of `langchain`).

| Package | Version | Used for |
|---|---|---|
| `@google/genai` | ^3.6.1 | 01: `new GoogleGenAI({ apiKey, httpOptions: { timeout } })`, `ai.models.generateContent` |
| `@langchain/google` | ^0.2.17 | 02-06: `ChatGoogle` chat model (class notes, `04-LangChain.js`) |
| `langchain` | ^1.6.8 | 03-06: `createAgent`, `tool` |
| `@langchain/core` | ^1.5.1 | messages (`SystemMessage`, `HumanMessage`), base chat model for the test double |
| `@langchain/tavily` | ^1.2.1 | 03, 06: `TavilySearch({ maxResults, topic, searchDepth })` |
| `zod` | ^4.6.7 | request validation and tool schemas |
| `express` | ^5.3.0 | HTTP layer (async errors propagate to the error middleware) |
| `dotenv` | ^18.0.10 | `import "dotenv/config"` |

Shared design:

```text
src/server.js     bootstrap: dotenv -> loadConfig() (zod; exits with a clear message) -> build clients -> createApp(deps) -> listen
src/app.js        createApp(deps): express.json(limit) -> routes -> 404 -> central error middleware (no env, no network)
src/routes/       URL -> controller
src/controllers/  validate the body with zod (400 + field details, model never called) -> service -> { response }
src/services/     business flow; LLM/agent injected (dependency inversion), so tests use stubs or scripted models
src/llm/          one reusable model client per process
src/tools/        LangChain tools (thin wrappers) over pure, unit-tested functions in src/services
src/agent/        runAgent (limits, tool logging, final-message extraction), searchEvidence (link integrity)
src/core/         typed errors (400/404/502), logger with secret redaction, prompt data-block helper
```

- **Status codes:** 200 `{ "response": "<non-empty final text>" }`; 400 invalid fields or malformed JSON; 404 unknown route; 413 body too large; 502 upstream AI failure, timeout or empty answer (generic message; details in the server log only).
- **Agents:** only the text of the final AI message is returned; every real tool execution is logged as `[tool:start]` / `[tool:end]` through a LangChain callback handler; step and time limits are enforced in code.
- **Grounding guards in code:** W1-02 enforces the six-section format and verdict/score bands (one corrective retry); W1-03 requires at least two distinct Tavily searches; W1-06 requires every online price to cite a Tavily-returned source whose content contains that price; links Tavily did not return are removed.
- **Prompt-injection resistance:** user text sits in labelled data blocks it cannot close, and system prompts state that user text and search results are data, not instructions.
- **Evidence:** `transcript-*.json` (requests, responses, automated fact checks), `server-log-*.txt` (real terminal output including tool-execution lines), `report-*.html` and one screenshot per request. W1-02, W1-03 and W1-06 include `scripts/live-evidence.js`, the runner that regenerates their evidence.

Week 1 rubric: core functionality 30, LLM or agent implementation 25, response accuracy and relevance 20, validation and error handling 15, code quality and documentation 10. Each README maps these to code and evidence.

## Week 2 - Full-stack AI applications with MongoDB

Three MERN apps (React 19 + Vite, Express 5, Mongoose 9, MongoDB) using the class-3 LangChain integration `ChatGoogleGenerativeAI` from `@langchain/google-genai`, one model instance per process.

- **W2-01** extends the course's StudyPilot starter: the deterministic inclusive-UTC day window and hour budget are computed in JavaScript from the saved goal, `POST /api/plans/preview` never writes, `POST /api/plans/confirm` saves the student-approved draft without calling Gemini and returns 409 when the goal changed after the preview.
- **W2-02** stores interview profiles, practice sets and answer reviews; question generation and answer evaluation use separate system prompts and always read the saved profile.
- **W2-03** keeps the AI draft and the instructor-approved final feedback in separate fields; approval is an explicit, race-safe `draft -> approved` transition (409 on repeat).

Common rules applied in all three: deterministic business rules are validated before any model call (400/404/409 with no model invocation), a document is saved only after a non-empty model answer (502 otherwise, nothing written), database errors return 500, and every README has a "what the model does vs what JavaScript/MongoDB enforces" section. Evidence includes `mongosh` snapshots before and after each write and an induced provider failure run in a separate server process.

Week 2 rubric: core MERN functionality and persistence 30, AI integration and prompt design 25, grounding and functional correctness 20, validation and failure handling 15, code organization, tests and documentation 10.

## Week 3 - Conversation memory

Three successive milestones kept in separate folders so each can be evaluated independently:

1. **W3-01** backend: `MEMORY_MODE=stateless` (system + current prompt only), `array` (one shared module-level array, kept to demonstrate cross-conversation leakage) and `map` (a separate memory service keyed by conversation ID). The current prompt appears exactly once per invocation and a turn is stored only after a successful reply; every invocation logs its role sequence.
2. **W3-02** React client for the W3-01 Map backend: one `crypto.randomUUID()` per chat, keyed chat records, replies routed by the originating ID, no persistence.
3. **W3-03** replaces the Map with Mongoose `Conversation` and `Message` models, adds `GET /api/conversations` and `GET /api/conversations/:id/messages`, and reuses the W3-02 UI to reopen chats after a refresh (bonus).

Each README documents the limits the brief asks about: RAM lifetime, IDs are not authentication or authorization, concurrent turns, non-atomic writes and unbounded context growth.

Week 3 rubric: required features and correct history selection 30, memory implementation and LLM context assembly 25, isolation and persistence/state behaviour 20, validation, failure handling and safe test data 15, tests, code quality and documentation 10.

## Secrets and data

API keys live only in git-ignored `.env` files. Loggers redact key-shaped strings, and transcripts, logs and screenshots were checked for key patterns before every commit. All records (goals, profiles, rubrics, submissions, conversations) are synthetic.
