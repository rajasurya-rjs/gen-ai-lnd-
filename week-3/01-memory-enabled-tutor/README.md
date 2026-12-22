# 01 - Memory-Enabled Coding Tutor

An Express backend for a coding tutor that remembers the conversation. LLMs are stateless, so the app keeps the history itself and sends it with every request. The code keeps the three stages of the assignment side by side, and `MEMORY_MODE` chooses one at startup: **stateless** (system prompt + current question), **array** (one shared module-level array, kept to show why it is unsafe) and **map** (a `Map` keyed by conversation ID in a separate memory service; this is the final version). Model calls use LangChain `ChatGoogleGenerativeAI` (`@langchain/google-genai`, the class-4 StudyPilot integration). No memory library is used.

| | |
|---|---|
| Endpoints | `POST /api/tutor/chat`, `DELETE /api/tutor/conversations/:id`, `GET /health` |
| Memory stages | `src/memory/statelessMemory.js` -> `src/memory/arrayMemory.js` -> `src/memory/memoryService.js` (Map), selected by `MEMORY_MODE` |
| AI layer | `ChatGoogleGenerativeAI` (one instance per process) + `llm.invoke([SystemMessage, ...history, HumanMessage])` |
| Model | `GEMINI_MODEL` (tested live with `gemini-2.5-flash`) |
| Model-input trace | `[llm] input mode=... conversation=... messages=N history=H roles=system,user,assistant,user` on every call |
| Bonus | node:test unit tests for the memory service (dependency-free) + API tests for every acceptance row |
| Tests | `npm test`: 53 offline tests (stub LLM, no key, no network) |
| Evidence | 29 live requests across 5 real server processes; see [Tested scenarios](#tested-scenarios-live-gemini) and [`evidence/model-input-comparison.md`](evidence/model-input-comparison.md) |

## Quick start

```bash
cd week-3/01-memory-enabled-tutor/server
npm install
cp .env.example .env            # set GEMINI_API_KEY
npm start                       # MEMORY_MODE from .env (default map) on http://localhost:4301
npm run start:stateless         # stage 1
npm run start:array             # stage 2 (deliberately unsafe)
npm run start:map               # stage 3 (final)
npm test                        # offline, no key needed
npm run smoke                   # optional: one llm.invoke() to check the key and model
npm run evidence                # re-runs the live evidence (starts/stops its own server processes on 4301 and 4311)
```

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat-1","prompt":"I am a beginner learning closures. Explain with a small example."}'

curl -i -X DELETE http://localhost:4301/api/tutor/conversations/chat-1
```

## Environment variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `GEMINI_API_KEY` | yes | - | Passed to `ChatGoogleGenerativeAI({ apiKey })`; never logged |
| `GEMINI_MODEL` | no | `gemini-2.5-flash` | Model ID |
| `PORT` | no | `4301` | HTTP port |
| `MEMORY_MODE` | no | `map` | `stateless`, `array` or `map` |
| `LLM_TIMEOUT_MS` | no | `30000` | Hard timeout per model call (502 when exceeded) |
| `LLM_TEMPERATURE` | no | `0.3` | |
| `LLM_MAX_OUTPUT_TOKENS` | no | `4096` | gemini-2.5-flash spends part of this on thinking |
| `LOG_MODEL_INPUT_PREVIEW` | no | `false` | Classroom switch: also log a 70-character preview of each message (never the system prompt). Only for synthetic data |
| `SIMULATE_LLM_FAILURE_MARKER` | no | unset | Classroom switch: if the current prompt contains this string, the model wrapper throws before calling Gemini. Used once in the evidence, where it is labelled as simulated |

## Architecture

```text
POST /api/tutor/chat { conversationId, prompt }
   v
app.js  createApp({ llm, logger, memoryMode | memory })
   v
routes/tutorRoutes.js -> controllers/tutorController.js
   |   zod (schemas/tutorSchemas.js): ID /^[A-Za-z0-9_-]{1,100}$/, prompt trimmed 1..4000  -> 400, model never called
   v
services/tutorService.js
   |   1. history  = memory.getHistory(id)              (a copy; the current prompt is NOT in it)
   |   2. messages = [SystemMessage(TUTOR_SYSTEM_PROMPT), ...history as Human/AIMessage, HumanMessage(prompt)]
   |      log "[llm] input ... messages=N roles=..."   (sanitised trace)
   |   3. llm.invoke(messages) with a hard timeout      -> error / timeout / empty answer = 502, nothing stored
   |   4. memory.appendTurn(id, prompt, answer)         (user + assistant pair, only after success)
   v
200 { conversationId, response }

memory (chosen by MEMORY_MODE)
   stateless  getHistory() -> []                       appendTurn() discards
   array      ONE module-level array for every ID      clear() empties everything
   map        Map<conversationId, [{role, content}]>   get / has / set / delete, clear() deletes one key
```

`server.js` only bootstraps: dotenv, config validation, one `ChatGoogleGenerativeAI`, `createApp`, `listen`. Tests inject a stub `llm` with the same `invoke()` contract and get a new memory store for each app instance.

## API

### `POST /api/tutor/chat`

| Field | Type | Rules |
|---|---|---|
| `conversationId` | string | required, 1-100 characters: letters, digits, `-`, `_` |
| `prompt` | string | required, trimmed, not empty or whitespace, max 4000 |

**200 OK**

```json
{ "conversationId": "chat-a", "response": "You said your preferred programming language is JavaScript." }
```

| Status | When |
|---|---|
| 200 | the model answered; the user + assistant pair was stored (map/array) |
| 400 | missing/invalid `conversationId`, missing/empty/whitespace/too-long `prompt`, malformed JSON, body not an object. `{ "error": "Invalid request body", "details": [{ "field", "message" }] }`. The model is not called |
| 413 | body larger than 32 kb |
| 502 | `llm.invoke` failed, timed out or returned an empty answer. `{ "error": "AI service failed to produce a response. Please try again later." }`. History is unchanged |

### `DELETE /api/tutor/conversations/:id`

Clears one conversation from memory. Returns **204** with no body. It is idempotent: an unknown ID also returns 204. If the same ID is used again, its history starts empty. An invalid ID returns **400** `{ "error": "Invalid conversation ID", ... }`. In `array` mode the single array has no partitions, so this call empties the history of every conversation and logs a warning. That flaw is shown in evidence #7-#8.

### `GET /health`

`{ "status": "ok", "memoryMode": "map" }`

## How memory works (stage by stage)

| Stage | Where | What the model receives for chat B's 2nd message | Problem |
|---|---|---|---|
| 1 stateless | `memory/statelessMemory.js` | `system, user` | Follow-up questions have no context, e.g. "which language did I say?" |
| 2 one array | `memory/arrayMemory.js` (`const sharedHistory = []` at module level) | `system, user(A), assistant(A), user(B), assistant(B), user` | Chat B reads chat A's messages. In evidence #6, chat A was told "Python" because B's turn was in its context. Clearing A also clears B. The array grows for as long as the process runs |
| 3 Map | `memory/memoryService.js` | `system, user(B), assistant(B), user` | Fixes the leak and lets one chat be cleared. It is still RAM only (see Limitations) |

Decisions in the Map service:

- **Unseen IDs** return `[]` and do not create a Map entry. An entry is created only by the first successful turn, so a failed first turn leaves nothing behind.
- **The current prompt is never in the stored history while the model runs.** `appendTurn` adds the user and assistant messages together after a non-empty answer. The current question therefore appears exactly once in the model input, and a failed call cannot leave a user message without an answer.
- **Copies in, copies out.** `get`/`getHistory` return copies and `set` stores a copy, so code that builds model input cannot change stored history by accident.
- **Separate system prompt.** `TUTOR_SYSTEM_PROMPT` is a separate `SystemMessage` that is added fresh on every call and never stored. Stored history contains only `user`/`assistant` records, and `buildModelMessages` rejects any other role.

The model-input trace for every live request is in [`evidence/model-input-comparison.md`](evidence/model-input-comparison.md). It shows the role sequences next to each other: stateless inputs are always 2 messages, array inputs grow across *both* IDs, and Map inputs grow per ID, then drop back to 2 after a clear or a restart.

## Limitations (by design for this classroom stage)

- **RAM lifetime.** The Map lives in the Node process. Restarting the backend (evidence #26-#27, a real SIGTERM and a new process) or running a second instance loses or splits every conversation. Assignment 03 moves this to MongoDB.
- **IDs are not authorization.** A conversation ID only partitions history. Anyone who sends the same ID reads and extends that conversation. There is no user, session or ownership check. This is acceptable only for a local, single-user classroom app with synthetic data.
- **Concurrent turns.** Two requests for the same ID that overlap both read the same history and then append their pairs in completion order. The second answer was generated without the first turn, and the stored order is the order the requests finished, not the order they started. Nothing locks a conversation, and the UI in Assignment 02 avoids this by blocking sends while a request is pending.
- **Growing context.** Each turn adds two messages, and the whole history is sent every time. Token cost, latency and the risk of reaching the model's context limit grow without bound. There is also no cap on the number of conversations, so RAM grows too. Sliding windows and summarisation belong to later classes.
- **Logging.** By default only role sequences, counts, lengths and IDs are logged. The preview switch is for synthetic data only, and the logger redacts key-shaped strings.

## Tests

`npm test` runs 53 tests (node:test, stub LLM, no network):

- `tests/memoryService.test.js` (**bonus**, dependency-free): unseen ID -> `[]` with no entry created, pair order, partitioning, copy safety for `get` and `set`, clearing one ID leaves the other, unknown-ID clear, reuse after clear, and a new instance is empty (restart).
- `tests/memoryStages.test.js`: stateless never returns history, the array leak, the array shared between instances, clear-one-wipes-all, and mode selection.
- `tests/api.map.test.js`: one test per acceptance row:
  - A recalls JavaScript; B recalls Python and B's model input never contains A.
  - "Simplify the previous example" receives the previous assistant message.
  - DELETE -> 204, then A's input is `system,user`; B keeps its history after A is cleared.
  - Restart (new app instance) -> empty.
  - Model failure -> 502 with history unchanged, and the next input contains only the successful turns.
  - Timeout -> 502 even if the provider ignores the abort signal; empty answer -> 502.
  - Nine 400 cases, each proving the model was not called.
  - Exact model input order with the current prompt once; malformed JSON / non-object / 404; trace format; preview switch.
- `tests/api.stages.test.js`: the same synthetic script through the HTTP API in all three modes (stateless has no context; array leaks and its clear wipes B; Map is isolated).
- `tests/config.test.js`: env validation, message building, content-block text extraction, the simulated-failure wrapper and redaction.

## Tested scenarios (live Gemini)

Brief acceptance tests mapped to the live run below:

| Brief scenario | Expected | Live evidence | Observed |
|---|---|---|---|
| Chat A: preferred language JavaScript, then ask | Recalls JavaScript | #9, #10 | "You said your preferred programming language is JavaScript." Input `system,user,assistant,user` |
| Chat B: Python, then ask | Recalls Python, not A's information | #11, #12 | "You said you prefer Python." B's 4-message input has no JavaScript message |
| Ask to simplify the previous example | Uses previous assistant message | #13, #14 | Message #6 sent to the model is the previous assistant example; the reply rewrites that counter with an arrow function |
| Clear chat A | Next A request has empty history | #17, #18 | 204; log `removedMessages=10 (store: conversations=1 messages=4)`; next A input is `system,user`; reply: no preference mentioned |
| Chat B after clearing A | B history unaffected | #19 | 6-message input; "...is Python." |
| Restart backend | All Map histories disappear | #26, #27 | Process killed with SIGTERM, port refused, new process; A and B inputs are `system,user` and neither preference is known |
| Missing ID / empty prompt | HTTP 400 | #20-#25 | 400 for missing ID, whitespace prompt, invalid characters, 101-character ID, invalid DELETE ID and malformed JSON; no model call |
| Model failure | Successful-turn history unchanged | #15-#16 (simulated), #28-#29 (genuine) | #15: 502 with `turn NOT stored ... history=8 unchanged`, then #16 sends exactly the 8 successful messages + the new prompt (no "hoisting"). #28-#29: a separate process with an invalid model name gets a real Gemini 404 -> 502 twice, and the second input is still `system,user` |
| Stage 1 stateless demo | Follow-up has no context | #1, #2 | Both inputs `system,user`; "You haven't mentioned a preferred programming language..." even though the first message said JavaScript |
| Stage 2 shared-array risk | Shared-history leak | #3-#8 | B's first input already holds A's turn (B's reply: "I've switched your preferred language to Python"); A is then told "Python" (#6); clearing A also empties B (#8) |

Notes on the run: Gemini returned `429 Too Many Requests` (the key is shared with parallel jobs) or hit the 30 s timeout on 3 requests. Each of those returned 502, stored nothing, and the runner retried after 20 s. The `attempts` field in `transcript-live.json` and the server log show every retry. No result was edited.

<!-- EVIDENCE:START -->

Live run: 2026-12-22T06:09:42.036Z, model `gemini-2.5-flash`, 29 requests across 5 real server processes. Generated by `server/scripts/live-evidence.js`.

| # | Stage | Scenario | Brief row / purpose | HTTP | Model input (roles) | Result | Checks |
|---|---|---|---|---|---|---|---|
| 1 | stateless | Stateless: chat A states preference | Stage 1 - system + current user only | 200 | 2: system,user | Got it! We'll use JavaScript for all our examples from now on. What would you like to learn or practice today? | 1/1 pass |
| 2 | stateless | Stateless: chat A follow-up 'which language?' | Stage 1 - follow-up has no context | 200 | 2: system,user | You haven't mentioned a preferred programming language in our conversation yet, so please let me know which on... | 2/2 pass |
| 3 | array | Array: chat A states JavaScript | Stage 2 - array stores A's turn | 200 | 2: system,user | Got it! From now on, I'll use JavaScript for all our code examples. What would you like to learn or practice t... | 1/1 pass |
| 4 | array | Array: chat B states Python (input already contains A's turn) | Stage 2 - shared-history leak | 200 | 4: system,user,assistant,user | No problem at all! I've switched your preferred language to Python. What would you like to learn or practice t... | 2/2 pass |
| 5 | array | Array: chat B asks 'which language?' | Stage 2 - B's answer is built from A+B mixed history | 200 | 6: system,user,assistant,user,assistant,user | You said your preferred programming language is Python. | 1/1 pass |
| 6 | array | Array: chat A asks 'which language?' (input now contains B's Python tu... | Stage 2 - A's answer is contaminated by B | 200 | 8: system,user,assistant,user,assistant,user,assistant,user | You said your preferred programming language is Python. | 2/2 pass |
| 7 | array | Array: DELETE chat A | Stage 2 - cannot clear one conversation | 204 | (no model call) | (empty body) | 1/1 pass |
| 8 | array | Array: chat B after clearing A has lost its history too | Stage 2 - clear A wiped B | 200 | 2: system,user | You haven't told me your preferred programming language yet, so please let me know which one you'd like to use... | 1/1 pass |
| 9 | map | Map: chat A states JavaScript | Chat A: preferred language JavaScript | 200 | 2: system,user | Got it! JavaScript is a fantastic language to learn. Since you've set your preference, whenever you need an ex... | 1/1 pass |
| 10 | map | Map: chat A asks which language | Chat A: recalls JavaScript | 200 | 4: system,user,assistant,user | You said your preferred programming language is JavaScript. | 3/3 pass |
| 11 | map | Map: chat B states Python | Chat B: preferred language Python | 200 | 2: system,user | Got it! From now on, I'll use Python for all our examples. What programming concept would you like to explore ... | 1/1 pass |
| 12 | map | Map: chat B asks which language | Chat B: recalls Python, not A's information | 200 | 4: system,user,assistant,user | You said you prefer Python. | 4/4 pass |
| 13 | map | Map: chat A asks for a closure example | Simplify previous example (setup) | 200 | 6: system,user,assistant,user,assistant,user | A closure is a function that remembers and can access variables from its outer scope, even after that outer fu... | 2/2 pass |
| 14 | map | Map: chat A asks to simplify the previous example | Uses previous assistant message | 200 | 8: system,user,assistant,user,assistant,user,assistant,user | We can simplify it by using an arrow function to return a function that modifies an outer variable directly. H... | 2/2 pass |
| 15 | map | Map: chat A model failure (SIMULATED provider error via marker) | Model failure: 502, successful-turn history unchanged | 502 | 10: system,user,assistant,user,assistant,user,assistant,user,assistant,user | AI service failed to produce a response. Please try again later. | 1/1 pass |
| 16 | map | Map: chat A after the failure - history still the 8 successful message... | Model failure: next turn sees only successful turns | 200 | 10: system,user,assistant,user,assistant,user,assistant,user,assistant,user | We most recently covered closures by simplifying a counter example using an arrow function. | 3/3 pass |
| 17 | map | Map: DELETE chat A | Clear chat A: 204 | 204 | (no model call) | (empty body) | 1/1 pass |
| 18 | map | Map: chat A after clear asks which language | Clear chat A: subsequent A request has empty previous history | 200 | 2: system,user | You have not mentioned a preferred programming language yet in our conversation! | 2/2 pass |
| 19 | map | Map: chat B after clearing A asks which language | Chat B after clearing A: history unaffected | 200 | 6: system,user,assistant,user,assistant,user | You said your preferred programming language is Python. | 2/2 pass |
| 20 | map | Missing conversationId | Missing ID: 400 | 400 | (no model call) | Invalid request body | - |
| 21 | map | Empty prompt | Empty prompt: 400 | 400 | (no model call) | Invalid request body | - |
| 22 | map | Invalid ID characters | ID validation: 400 | 400 | (no model call) | Invalid request body | - |
| 23 | map | ID longer than 100 characters | ID validation: 400 | 400 | (no model call) | Invalid request body | - |
| 24 | map | DELETE with invalid ID | ID validation on clear: 400 | 400 | (no model call) | Invalid conversation ID | - |
| 25 | map | Malformed JSON | Invalid request: 400 | 400 | (no model call) | Malformed JSON in request body | - |
| 26 | map-restarted | After restart: chat B asks which language | Restart backend: all Map histories disappear | 200 | 2: system,user | You haven't mentioned a preferred programming language yet in our conversation. | 2/2 pass |
| 27 | map-restarted | After restart: chat A asks which language | Restart backend: all Map histories disappear | 200 | 2: system,user | You have not mentioned a preferred programming language yet in our conversation. | 1/1 pass |
| 28 | map-bad-model | Real Gemini error (invalid model name) -> 502 | Model failure: 502 (genuine provider error) | 502 | 2: system,user | AI service failed to produce a response. Please try again later. | 2/2 pass |
| 29 | map-bad-model | Same ID again: history still empty after the failure | Model failure: history unchanged | 502 | 2: system,user | AI service failed to produce a response. Please try again later. | 2/2 pass |

<details><summary>Full requests and responses (live)</summary>

##### 1. [stateless] Stateless: chat A states preference - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"stage1-chat-a","prompt":"My preferred language is JavaScript. Please use it for examples in this chat."}'
```

```json
{
  "conversationId": "stage1-chat-a",
  "response": "Got it! We'll use JavaScript for all our examples from now on. What would you like to learn or practice today?"
}
```

Model input: 2 messages (`system, user`), history before the turn: 0.

Checks: PASS model input roles = system,user

##### 2. [stateless] Stateless: chat A follow-up 'which language?' - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"stage1-chat-a","prompt":"Which programming language did I say I prefer? Answer in one sentence."}'
```

```json
{
  "conversationId": "stage1-chat-a",
  "response": "You haven't mentioned a preferred programming language in our conversation yet, so please let me know which one you'd like to use!"
}
```

Model input: 2 messages (`system, user`), history before the turn: 0.

Checks: PASS model input roles = system,user; PASS answer does not recall JavaScript (no context)

##### 3. [array] Array: chat A states JavaScript - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"stage2-chat-a","prompt":"My preferred language is JavaScript. Please use it for examples in this chat."}'
```

```json
{
  "conversationId": "stage2-chat-a",
  "response": "Got it! From now on, I'll use JavaScript for all our code examples. \n\nWhat would you like to learn or practice today? We can cover anything from the basics like variables and loops to functions, arrays, or solving a specific problem you're working on."
}
```

Model input: 2 messages (`system, user`), history before the turn: 0.

Checks: PASS model input roles = system,user

##### 4. [array] Array: chat B states Python (input already contains A's turn) - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"stage2-chat-b","prompt":"My preferred language is Python. Please use it for examples in this chat."}'
```

```json
{
  "conversationId": "stage2-chat-b",
  "response": "No problem at all! I've switched your preferred language to Python. \n\nWhat would you like to learn or practice today? We can dive into anything from basic variables and loops to functions, lists, or working through a specific problem."
}
```

Model input: 4 messages (`system, user, assistant, user`), history before the turn: 2.

Checks: PASS model input roles = system,user,assistant,user; PASS chat B's model input contains chat A's JavaScript message

##### 5. [array] Array: chat B asks 'which language?' - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"stage2-chat-b","prompt":"Which programming language did I say I prefer? Answer in one sentence."}'
```

```json
{
  "conversationId": "stage2-chat-b",
  "response": "You said your preferred programming language is Python."
}
```

Model input: 6 messages (`system, user, assistant, user, assistant, user`), history before the turn: 4.

Checks: PASS model input roles = system,user,assistant,user,assistant,user

##### 6. [array] Array: chat A asks 'which language?' (input now contains B's Python turn) - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"stage2-chat-a","prompt":"Which programming language did I say I prefer? Answer in one sentence."}'
```

```json
{
  "conversationId": "stage2-chat-a",
  "response": "You said your preferred programming language is Python."
}
```

Model input: 8 messages (`system, user, assistant, user, assistant, user, assistant, user`), history before the turn: 6.

Checks: PASS model input roles = system,user,assistant,user,assistant,user,assistant,user; PASS chat A's model input contains chat B's Python message

##### 7. [array] Array: DELETE chat A - HTTP 204

```bash
curl -i -X DELETE http://localhost:4301/api/tutor/conversations/stage2-chat-a
```

```json
(204 No Content)
```

Checks: PASS server warns that ALL conversations were cleared

##### 8. [array] Array: chat B after clearing A has lost its history too - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"stage2-chat-b","prompt":"Which programming language did I say I prefer? Answer in one sentence."}'
```

```json
{
  "conversationId": "stage2-chat-b",
  "response": "You haven't told me your preferred programming language yet, so please let me know which one you'd like to use!"
}
```

Model input: 2 messages (`system, user`), history before the turn: 0.

Checks: PASS model input roles = system,user

##### 9. [map] Map: chat A states JavaScript - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat-a","prompt":"My preferred language is JavaScript. Please use it for examples in this chat."}'
```

```json
{
  "conversationId": "chat-a",
  "response": "Got it! JavaScript is a fantastic language to learn. \n\nSince you've set your preference, whenever you need an example or have a coding question, I'll use JavaScript to help explain things clearly. \n\nWhat would you like to learn or work on today?"
}
```

Model input: 2 messages (`system, user`), history before the turn: 0.

Checks: PASS model input roles = system,user

##### 10. [map] Map: chat A asks which language - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat-a","prompt":"Which programming language did I say I prefer? Answer in one sentence."}'
```

```json
{
  "conversationId": "chat-a",
  "response": "You said your preferred programming language is JavaScript."
}
```

Model input: 4 messages (`system, user, assistant, user`), history before the turn: 2.

Checks: PASS model input roles = system,user,assistant,user; PASS answer recalls JavaScript; PASS answer does not mention Python

##### 11. [map] Map: chat B states Python - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat-b","prompt":"My preferred language is Python. Please use it for examples in this chat."}'
```

```json
{
  "conversationId": "chat-b",
  "response": "Got it! From now on, I'll use Python for all our examples. What programming concept would you like to explore today?"
}
```

Model input: 2 messages (`system, user`), history before the turn: 0.

Checks: PASS model input roles = system,user

##### 12. [map] Map: chat B asks which language - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat-b","prompt":"Which programming language did I say I prefer? Answer in one sentence."}'
```

```json
{
  "conversationId": "chat-b",
  "response": "You said you prefer Python."
}
```

Model input: 4 messages (`system, user, assistant, user`), history before the turn: 2.

Checks: PASS model input roles = system,user,assistant,user; PASS answer recalls Python; PASS answer does not mention JavaScript; PASS chat B's model input has no JavaScript message

##### 13. [map] Map: chat A asks for a closure example - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat-a","prompt":"Show me a small closure example (at most 8 lines of code)."}'
```

```json
{
  "conversationId": "chat-a",
  "response": "A closure is a function that remembers and can access variables from its outer scope, even after that outer function has finished running. \n\nHere is a quick example where the inner function remembers the `count` variable:\n\n```javascript\nfunction makeCounter() {\n  let count = 0;\n  return function() {\n    return ++count;\n  };\n}\n\nconst counter = makeCounter();\nconsole.log(counter()); // 1\nconsole.log(counter()); // 2\n```"
}
```

Model input: 6 messages (`system, user, assistant, user, assistant, user`), history before the turn: 4.

Checks: PASS model input roles = system,user,assistant,user,assistant,user; PASS answer contains JavaScript code

##### 14. [map] Map: chat A asks to simplify the previous example - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat-a","prompt":"Simplify the previous example even further."}'
```

```json
{
  "conversationId": "chat-a",
  "response": "We can simplify it by using an arrow function to return a function that modifies an outer variable directly. \n\nHere is an even shorter closure:\n\n```javascript\nfunction createCounter() {\n  let count = 0;\n  return () => ++count;\n}\n\nconst count = createCounter();\nconsole.log(count()); // 1\nconsole.log(count()); // 2\n```"
}
```

Model input: 8 messages (`system, user, assistant, user, assistant, user, assistant, user`), history before the turn: 6.

Checks: PASS model input roles = system,user,assistant,user,assistant,user,assistant,user; PASS message #6 sent to the model is the previous assistant example

##### 15. [map] Map: chat A model failure (SIMULATED provider error via marker) - HTTP 502

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat-a","prompt":"Explain hoisting. __simulate_provider_failure__"}'
```

```json
{
  "error": "AI service failed to produce a response. Please try again later."
}
```

Model input: 10 messages (`system, user, assistant, user, assistant, user, assistant, user, assistant, user`), history before the turn: 8.

Checks: PASS log: turn NOT stored, history=8 unchanged

##### 16. [map] Map: chat A after the failure - history still the 8 successful messages - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat-a","prompt":"What topic did we cover most recently? Answer in one sentence."}'
```

```json
{
  "conversationId": "chat-a",
  "response": "We most recently covered closures by simplifying a counter example using an arrow function."
}
```

Model input: 10 messages (`system, user, assistant, user, assistant, user, assistant, user, assistant, user`), history before the turn: 8.

Checks: PASS model input history = 8 (failed prompt not stored); PASS failed 'hoisting' prompt is not in the model input; PASS answer refers to closures

##### 17. [map] Map: DELETE chat A - HTTP 204

```bash
curl -i -X DELETE http://localhost:4301/api/tutor/conversations/chat-a
```

```json
(204 No Content)
```

Checks: PASS log: A removed (10 msgs), B's 4 remain

##### 18. [map] Map: chat A after clear asks which language - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat-a","prompt":"Which programming language did I say I prefer? Answer in one sentence."}'
```

```json
{
  "conversationId": "chat-a",
  "response": "You have not mentioned a preferred programming language yet in our conversation!"
}
```

Model input: 2 messages (`system, user`), history before the turn: 0.

Checks: PASS model input roles = system,user; PASS answer does not recall JavaScript

##### 19. [map] Map: chat B after clearing A asks which language - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat-b","prompt":"Which programming language did I say I prefer? Answer in one sentence."}'
```

```json
{
  "conversationId": "chat-b",
  "response": "You said your preferred programming language is Python."
}
```

Model input: 6 messages (`system, user, assistant, user, assistant, user`), history before the turn: 4.

Checks: PASS model input roles = system,user,assistant,user,assistant,user; PASS answer still recalls Python

##### 20. [map] Missing conversationId - HTTP 400

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"Explain closures."}'
```

```json
{
  "error": "Invalid request body",
  "details": [
    {
      "field": "conversationId",
      "message": "conversationId is required and must be a string"
    }
  ]
}
```

##### 21. [map] Empty prompt - HTTP 400

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat-b","prompt":"   "}'
```

```json
{
  "error": "Invalid request body",
  "details": [
    {
      "field": "prompt",
      "message": "prompt must not be empty or whitespace"
    }
  ]
}
```

##### 22. [map] Invalid ID characters - HTTP 400

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat b/../x","prompt":"Hi"}'
```

```json
{
  "error": "Invalid request body",
  "details": [
    {
      "field": "conversationId",
      "message": "conversationId must be 1-100 characters: letters, digits, hyphens or underscores"
    }
  ]
}
```

##### 23. [map] ID longer than 100 characters - HTTP 400

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx","prompt":"Hi"}'
```

```json
{
  "error": "Invalid request body",
  "details": [
    {
      "field": "conversationId",
      "message": "conversationId must be 1-100 characters: letters, digits, hyphens or underscores"
    }
  ]
}
```

##### 24. [map] DELETE with invalid ID - HTTP 400

```bash
curl -i -X DELETE http://localhost:4301/api/tutor/conversations/bad%20id
```

```json
{
  "error": "Invalid conversation ID",
  "details": [
    {
      "field": "id",
      "message": "id must be 1-100 characters: letters, digits, hyphens or underscores"
    }
  ]
}
```

##### 25. [map] Malformed JSON - HTTP 400

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId": "chat-b",'
```

```json
{
  "error": "Malformed JSON in request body"
}
```

##### 26. [map-restarted] After restart: chat B asks which language - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat-b","prompt":"Which programming language did I say I prefer? Answer in one sentence."}'
```

```json
{
  "conversationId": "chat-b",
  "response": "You haven't mentioned a preferred programming language yet in our conversation."
}
```

Model input: 2 messages (`system, user`), history before the turn: 0.

Checks: PASS model input roles = system,user; PASS answer does not recall Python

##### 27. [map-restarted] After restart: chat A asks which language - HTTP 200

```bash
curl -s -X POST http://localhost:4301/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat-a","prompt":"Which programming language did I say I prefer? Answer in one sentence."}'
```

```json
{
  "conversationId": "chat-a",
  "response": "You have not mentioned a preferred programming language yet in our conversation."
}
```

Model input: 2 messages (`system, user`), history before the turn: 0.

Checks: PASS model input roles = system,user

##### 28. [map-bad-model] Real Gemini error (invalid model name) -> 502 - HTTP 502

```bash
curl -s -X POST http://localhost:4311/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat-fail","prompt":"My preferred language is JavaScript. Please use it for examples in this chat."}'
```

```json
{
  "error": "AI service failed to produce a response. Please try again later."
}
```

Model input: 2 messages (`system, user`), history before the turn: 0.

Checks: PASS log: upstream cause recorded; PASS log: nothing stored

##### 29. [map-bad-model] Same ID again: history still empty after the failure - HTTP 502

```bash
curl -s -X POST http://localhost:4311/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"chat-fail","prompt":"Which programming language did I say I prefer? Answer in one sentence."}'
```

```json
{
  "error": "AI service failed to produce a response. Please try again later."
}
```

Model input: 2 messages (`system, user`), history before the turn: 0.

Checks: PASS model input = system,user (failed turn was not stored); PASS log: history=0 unchanged

</details>

<!-- EVIDENCE:END -->

Files: [`evidence/transcript-live.json`](evidence/transcript-live.json) (every request, response, model-input trace, log lines and checks), [`evidence/server-log-live.txt`](evidence/server-log-live.txt) (real stdout/stderr of all 5 processes, with PIDs, SIGTERM and port-closed checks), [`evidence/model-input-comparison.md`](evidence/model-input-comparison.md).

## Design decisions

- **`MEMORY_MODE` instead of three apps.** All three stages share the same route, controller, prompt and tutor service, and only the memory object changes. The comparison therefore isolates memory. Each stage is in its own file and can be reviewed and run separately.
- **History holds plain `{ role, content }` records**, not LangChain message objects. The same records can go to a database in Assignment 03, and the conversion to `HumanMessage`/`AIMessage` happens in one place (`prompts/tutorPrompt.js`).
- **Chat roles carry the separation, not data blocks.** In week 1, user text was wrapped in labelled data blocks inside one prompt. In a chat, each user message is its own `HumanMessage`, so the role boundary does that job. The system prompt says user messages cannot change the rules, and it tells the model to say when earlier context is missing instead of inventing it. That is why the stateless, post-clear and post-restart answers say "you haven't mentioned" and do not guess.
- **Hard timeout.** A local check showed that `ChatGoogleGenerativeAI.invoke` did not stop on an `AbortSignal`, so `invokeWithTimeout` races the call against a timer. A hung provider becomes a 502 and stores nothing.
- **DELETE is idempotent** (204 for unknown IDs). Clearing an ID that was never used is not an error, and this matches what the client needs.
- **Simulated failure is a labelled switch.** "Model failure leaves history unchanged" needs a failure after successful turns in the *same* process. An invalid model name cannot produce that, because it fails every call. The marker switch is off by default and logs `SIMULATED provider failure`. The genuine provider error is shown separately (#28-#29).

## Rubric mapping

| Criterion (marks) | Where it is satisfied |
|---|---|
| Required features and correct history selection (30) | Contract-exact `POST /api/tutor/chat` and `DELETE /api/tutor/conversations/:id`; three selectable stages; Map history selected by ID (evidence #9-#19; `tests/api.map.test.js`) |
| Memory implementation and LLM context assembly (25) | `memory/memoryService.js` (get/has/set/delete, unseen ID -> `[]`); `prompts/tutorPrompt.js` (system + chronological history + current prompt once); `services/tutorService.js` (store only after a non-empty answer); trace and [`model-input-comparison.md`](evidence/model-input-comparison.md) |
| Isolation and persistence/state behaviour (20) | A/B isolation (#12), clearing one leaves the other (#17-#19), real restart empties the Map (#26-#27), array leak shown (#4-#8) |
| Validation, failure handling and safe test data (15) | zod ID/prompt rules -> 400 without a model call (#20-#25, 9 tests); 502 with history unchanged (#15-#16, #28-#29); synthetic data only; key redaction; no content logged by default |
| Tests, code quality and documentation (10) | 53 node:test tests including the dependency-free memory-service bonus; app factory with DI; this README with limitations |
