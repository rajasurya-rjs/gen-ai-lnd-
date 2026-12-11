# AI Engineering - Week 1 Assignments

Six independent Node.js + Express backends covering classes 1 and 2:
- the Gemini SDK;
- LangChain `invoke()`;
- search-enabled agents with Tavily;
- custom tools with Zod;
- multi-tool agents.

Each assignment folder is a complete app with its own `package.json`, lockfile, `.env.example`, README, source, tests and live evidence.

| # | Assignment | Primary concept | Endpoint | Tests | Live evidence |
|---|---|---|---|---|---|
| 01 | [AI Customer Support Assistant](week-1/01-customer-support/) | Native Gemini SDK (`@google/genai`) | `POST /support/reply` | 25 | 12 requests |
| 02 | [AI Interview Feedback System](week-1/02-interview-evaluator/) | LangChain `ChatGoogle` + `llm.invoke()` | `POST /interview/evaluate` | 25 | 11 requests |
| 03 | [AI Career Research Assistant](week-1/03-career-research/) | `createAgent` + Tavily search | `POST /career/analyze` | 39 | 8 requests + search-failure run |
| 04 | [AI University Helpdesk Agent](week-1/04-university-helpdesk/) | One custom tool (`tool()` + Zod) | `POST /helpdesk/chat` | 28 | 12 requests |
| 05 | [AI Smart Expense Assistant](week-1/05-expense-assistant/) | Four custom tools (+ bonus write tool) | `POST /expenses/chat` | 33 | 14 requests |
| 06 | [AI Shopping Advisor](week-1/06-shopping-advisor/) | Internal tools + Tavily (+ bonus bundle tool) | `POST /shopping/chat` | 40 | 11 requests |

Every bonus challenge is implemented and marked **bonus** in the READMEs:
- 02: reference answer;
- 03: `weeksAvailable`;
- 05: `add_expense` with code-enforced authorization;
- 06: `calculate_bundle_price`.

## Common setup

Requirements: Node.js 20 or newer (developed on Node 22), a Gemini API key, and a Tavily API key for 03 and 06.

```bash
cd week-1/<assignment-folder>
npm install
cp .env.example .env     # fill in the keys; .env is git-ignored
npm start                # each app prints its URL (ports 4101-4106)
npm test                 # offline tests: no keys or network needed
npm run smoke            # optional live connectivity check
```

| Variable | Used by | Notes |
|---|---|---|
| `GEMINI_API_KEY` | all | Validated at startup; never logged (the logger redacts key-shaped strings) |
| `GEMINI_MODEL` | all | Default `gemini-2.5-flash` (the model used for the live evidence) |
| `TAVILY_API_KEY` | 03, 06 | Required by those two apps only |
| `PORT` | all | Defaults 4101-4106 |

## Packages (same libraries as the class code)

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

No frontend, database, RAG, memory or LangGraph APIs are used (LangGraph is only an internal dependency of `langchain`). Tests use Node's built-in `node:test` and `fetch`, so there are no extra test dependencies.

## Shared design (identical in every app)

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

- **Status codes everywhere:**

  | Status | Meaning |
  |---|---|
  | 200 | `{ "response": "<non-empty final text>" }` |
  | 400 | invalid fields or malformed JSON |
  | 404 | unknown route |
  | 413 | body too large |
  | 502 | upstream AI failure, timeout or empty answer (generic message; details in the server log only) |

- **Agents:**
  - Only the text of the **final AI message** is returned; tool calls and tool results never reach the client.
  - Every real tool execution is logged as `[tool:start] name args=...` / `[tool:end] name -> result`, via a LangChain callback handler.
  - Step and time limits are enforced in code (`recursionLimit`, `AbortSignal.timeout`).
- **Prompt-injection resistance:**
  - User text is placed in labelled data blocks that it cannot close.
  - System prompts state that user text and search results are data, not instructions.
  - Web links that Tavily did not return are removed in code.

## Evidence

Each app's `evidence/` folder contains:
- `transcript-*.json`: every live request and response, with automated fact checks against the brief or starter data;
- `server-log-*.txt`: the real terminal output, including tool-execution lines;
- `report-*.html`: the rendered report;
- `screenshots/*.png`: one per request.

Each README embeds the results table, the full curl commands and responses, and the tool-execution log excerpt. API keys are never printed; the logs were checked for key patterns before committing.

## Rubric mapping (applies to each assignment; details in each README)

| Criterion | Marks | Where to look |
|---|---:|---|
| Core functionality | 30 | Each README's "Tested requests": every acceptance test from the brief run live |
| LLM or agent implementation | 25 | `src/llm/`, `src/agent/`, `src/tools/`; tool-execution logs in `evidence/server-log-*.txt` |
| Response accuracy and relevance | 20 | Fact checks in `evidence/transcript-*.json`; deterministic tools for every number; source-link integrity |
| Validation and error handling | 15 | `src/schemas/`, `src/middleware/errorHandler.js`, the 400/404/502 tests and evidence rows |
| Code quality and documentation | 10 | Consistent layered structure, dependency injection, 190 offline tests, READMEs |
