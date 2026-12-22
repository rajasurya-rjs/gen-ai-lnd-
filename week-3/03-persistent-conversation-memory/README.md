# 03 - Persistent AI Conversation History

The tutor from Assignment 01, upgraded from a RAM `Map` to MongoDB. Each conversation is a `Conversation` document whose `_id` is the client's conversation ID, and each user or assistant message is a `Message` document. On every turn the server reads that conversation's history with an async lean query, turns it into `{ role, content }` records and then LangChain messages, calls Gemini, and only after a non-empty answer upserts the metadata and inserts the user/assistant pair. The chat contract is unchanged. Two read-only routes list and reopen conversations, and the bonus client (Assignment 02's UI) uses them to reopen chats after a browser refresh. This folder is a separate milestone: `01-memory-enabled-tutor` (Array/Map) is left untouched and can still be evaluated on its own.

| | |
|---|---|
| Endpoints | `POST /api/tutor/chat`, `GET /api/conversations`, `GET /api/conversations/:id/messages`, `DELETE /api/tutor/conversations/:id`, `GET /health` |
| Storage | Mongoose 9 `Conversation` + `Message`; database `w3_tutor_memory`; index `{ conversationId: 1, createdAt: 1, _id: 1 }` |
| AI layer | `ChatGoogleGenerativeAI` (`@langchain/google-genai`), one instance per process, `gemini-2.5-flash` |
| Server port / client port | 4303 / 5303 (Vite proxy `/api` -> 4303) |
| Tests | server `npm test`: 39 tests (mongodb-memory-server + stub LLM); client `npm test`: 33 tests |
| Evidence | 22 live server steps across 5 processes, `mongosh` snapshots `evidence/db-*.txt`, 5 Playwright screenshots of the bonus UI |

## Quick start

```bash
# MongoDB (local, no auth). Already running? skip.
brew tap mongodb/brew && brew install mongodb-community && brew services start mongodb-community
# any MongoDB URI works: set MONGO_URI

cd week-3/03-persistent-conversation-memory/server
npm install
cp .env.example .env              # set GEMINI_API_KEY; MONGO_URI=mongodb://127.0.0.1:27017/w3_tutor_memory
npm start                         # http://localhost:4303 (refuses to start if MongoDB is unreachable)
npm test                          # offline: mongodb-memory-server + stub LLM (no key, no running MongoDB)
npm run evidence                  # live run: RESETS w3_tutor_memory, uses ports 4303/4313/4323 and a private mongod on 27399

cd ../client                      # bonus UI
npm install
npm run dev                       # http://localhost:5303
npm test
npm run evidence                  # Playwright UI run (start after the server evidence; it reuses conversation A)
```

The first `npm test` downloads a `mongod` binary for mongodb-memory-server into `~/.cache/mongodb-binaries`. To reuse a local mongod instead, set `MONGOMS_SYSTEM_BINARY=$(which mongod)`.

## Environment variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `GEMINI_API_KEY` | yes | - | Never logged |
| `MONGO_URI` | yes | - | e.g. `mongodb://127.0.0.1:27017/w3_tutor_memory`; only host/port/db are logged |
| `GEMINI_MODEL` | no | `gemini-2.5-flash` | |
| `PORT` | no | `4303` | |
| `MONGO_SERVER_SELECTION_TIMEOUT_MS` | no | `5000` | How long a query waits for MongoDB before it fails (-> 500) |
| `LLM_TIMEOUT_MS` / `LLM_TEMPERATURE` / `LLM_MAX_OUTPUT_TOKENS` | no | `30000` / `0.3` / `4096` | |
| `LOG_MODEL_INPUT_PREVIEW` | no | `false` | Classroom switch: log 70-character previews of each message (synthetic data only) |

## Data model

| Collection | Fields | Notes |
|---|---|---|
| `conversations` (`models/Conversation.js`) | `_id` (string conversation ID), `title` (first prompt, trimmed, max 100), `createdAt`, `updatedAt` | `timestamps: true`; index `{ updatedAt: -1, _id: 1 }` for the list |
| `messages` (`models/Message.js`) | `_id` (ObjectId), `conversationId` (string, `ref: "Conversation"`), `role` (`user`/`assistant`), `content`, `createdAt`, `updatedAt` | compound index `{ conversationId: 1, createdAt: 1, _id: 1 }` (verified in [`evidence/db-indexes.txt`](evidence/db-indexes.txt)) |

`conversationId` is a reference by convention only. MongoDB does **not** enforce it as a foreign key. The repository writes both sides, and DELETE removes both. Both schemas use `bufferCommands: false`, so a query made while MongoDB is down fails quickly (it is not queued) and becomes a controlled 500.

Synthetic records from the live run ([`evidence/db-02-after-second-turn.txt`](evidence/db-02-after-second-turn.txt)):

```text
conversations: 1, messages: 4
- Conversation _id=0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01 title="My preferred language is JavaScript. Please use it for examples in this chat." createdAt=2026-12-22T06:21:45.190Z updatedAt=2026-12-22T06:21:51.983Z messages=4
  _id=6b2a16f9b7029201e518ef94 createdAt=2026-12-22T06:21:45.190Z role=user      content="My preferred language is JavaScript. ..."
  _id=6b2a16f9b7029201e518ef95 createdAt=2026-12-22T06:21:45.190Z role=assistant content="Got it! JavaScript is a fantastic language to learn. ..."
  _id=6b2a16ffb7029201e518ef96 createdAt=2026-12-22T06:21:51.983Z role=user      content="Which programming language did I say I prefer? Answer in one sentence."
  _id=6b2a16ffb7029201e518ef97 createdAt=2026-12-22T06:21:51.983Z role=assistant content="You said you prefer JavaScript."
```

Each pair shares one `createdAt`, and `_id` puts the user message before the assistant message. This is the tie-breaker case described in the brief.

## How history is retrieved and turned into model messages

```text
POST /api/tutor/chat { conversationId, prompt }
  zod: ID /^[A-Za-z0-9_-]{1,100}$/, prompt trimmed 1..4000            -> 400 (no DB, no model)
  1. repository.getHistory(id)                                         -> DB error: 500, model NOT called
       Message.find({ conversationId: id }, { _id: 0, role: 1, content: 1 })
              .sort({ createdAt: 1, _id: 1 })                          (uses the compound index)
              .lean()                                                  (plain objects, no Mongoose documents)
       .map(({ role, content }) => ({ role, content }))
  2. buildModelMessages(history, prompt)
       [ SystemMessage(TUTOR_SYSTEM_PROMPT),                           (never stored)
         ...history.map(user -> HumanMessage, assistant -> AIMessage), (chronological)
         HumanMessage(prompt) ]                                        (current prompt exactly once: not stored yet)
     log "[llm] input store=mongodb conversation=<id> messages=N history=H roles=system,user,assistant,user"
  3. llm.invoke(messages) with a hard timeout                          -> error/timeout/empty: 502, NOTHING written
  4. repository.saveTurn(id, prompt, answer)   (awaited)               -> DB error: 500 (no false success)
       a. Conversation.updateOne({ _id: id }, { $setOnInsert: { title: prompt.slice(0, 100) } }, { upsert: true })
            first turn: inserts { _id, title, createdAt, updatedAt }
            later turns: matches; the title is kept; Mongoose timestamps add updatedAt to $set (the "touch")
       b. Message.insertMany([user, assistant], { ordered: true })    both with createdAt = the same savedAt
  5. 200 { conversationId, response }
```

The `[llm] input` trace in [`evidence/server-log-live.txt`](evidence/server-log-live.txt) shows the result. After the restart, the first request for A logs `[db] history conversation=<A> messages=4` and then `[llm] input ... messages=6 history=4 roles=system,user,assistant,user,assistant,user`. The previews show the 4 stored messages followed by the new question.

### The successful-turn write is not atomic

The upsert and the `insertMany` are two separate operations, and there is no transaction (that would need a replica set). Possible partial states:

- **Upsert succeeds, `insertMany` fails.** The conversation metadata exists (title set, `updatedAt` touched) with no new messages. On a brand-new ID, it is listed with zero messages. The API answers 500, so the client never sees a success and can retry. The history stays consistent, but the list can show an empty conversation.
- **`insertMany` fails half-way.** With `ordered: true`, inserts stop at the first error, so the user message can be stored without its assistant reply. The next turn would then send two consecutive user messages. This has not happened in testing, but it is possible.
- **DELETE** removes the messages first and then the conversation, so a failure in between leaves an empty conversation and not messages without one.

A production version would use a transaction, or store the pair in one document, or run a repair job. That is out of scope for this class. The repository and this README do not claim atomicity.

## API

### `POST /api/tutor/chat` (contract unchanged from 01)

Request `{ "conversationId": "<1-100 of A-Za-z0-9_->", "prompt": "<1-4000 chars>" }` -> **200** `{ "conversationId", "response" }`.

| Status | When |
|---|---|
| 200 | answer generated **and** the turn written (both awaited) |
| 400 | invalid/missing ID or prompt, malformed JSON. Nothing is read or written and the model is not called |
| 502 | provider error, timeout or empty answer. `{ "error": "AI service failed to produce a response. Please try again later." }`. Nothing written |
| 500 | MongoDB read or write failed. `{ "error": "Database operation failed. Please try again later." }`. If the read fails, the model is not called. If the write fails after a good answer, the answer is **not** returned |

### `GET /api/conversations`

**200** - an array, most recently updated first (`updatedAt` desc, `_id` tie-breaker), at most 100. There is no model call.

```json
[
  { "id": "0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01", "title": "My preferred language is JavaScript. Please use it for examples in this chat.", "updatedAt": "2026-12-22T06:22:12.041Z" },
  { "id": "7c2e9d4f-1b3a-4c6d-8e7f-9a0b1c2d3e02", "title": "Which programming language did I say I prefer? Answer in one sentence.", "updatedAt": "2026-12-22T06:22:10.748Z" }
]
```

500 on a database failure.

### `GET /api/conversations/:id/messages`

**200** `{ "conversationId": "...", "messages": [{ "role": "user", "content": "..." }, { "role": "assistant", "content": "..." }] }` in chronological order (`createdAt`, then `_id`). Only `role` and `content` are returned. **404** `{ "error": "Conversation not found" }` for an unknown ID, **400** for an invalid ID, 500 on a database failure. There is no model call.

### `DELETE /api/tutor/conversations/:id` (kept, with new semantics)

In 01 this cleared one RAM entry. Here it **permanently deletes** the conversation document and all its messages from MongoDB (messages first). It returns **204** and is idempotent (an unknown ID also returns 204). An invalid ID returns 400. A later turn with the same ID starts a new conversation, and its title is that turn's prompt.

### `GET /health`

`{ "status": "ok", "database": "connected" | "disconnected" | ... }`. This lets you see that the process is alive while the database is down (evidence #21).

## Limitations

- **IDs do not establish ownership.** There is no authentication. `GET /api/conversations` lists **every** stored conversation, and anyone who has an ID can read, continue or delete it. This is acceptable only for a local, single-user classroom app with synthetic data. StudyPilot's reference refuses the list route when `NODE_ENV=production`; a real app needs users and a per-user filter.
- **Concurrent turns.** Two overlapping requests for one ID both read the same history, and neither sees the other's turn. Each pair is written with one shared `createdAt` and consecutive ObjectIds, so pairs stay adjacent and correctly ordered. However, the second answer was generated without the first turn. There is no per-conversation lock or version check.
- **Non-atomic writes** (see above).
- **Growing context.** The whole history is loaded and sent on every turn, so cost, latency and context-window risk grow with the conversation. Sliding windows and summaries are later topics. The list route is capped at 100 conversations, but the message history has no cap.
- **Persistence now depends on MongoDB.** A restart of the API keeps everything (evidence #3). If MongoDB is down, the API answers 500 and does not pretend to work (evidence #18-#22).

## Tests

Server, `npm test` (39 tests, `--test-concurrency=1`, each file has its own mongodb-memory-server). The old Map-only tests from 01 were **replaced**; they still exist and pass in the 01 folder.

- `tests/api.db.test.js`, one test per acceptance row:
  - Fresh ID -> 1 conversation + 2 messages.
  - Title truncated to 100 characters.
  - Second turn -> same metadata (title kept, `createdAt` same, `updatedAt` later) + 4 messages, and the exact model input order with the current prompt once.
  - **Restart:** `mongoose.disconnect()` + reconnect + a new `createApp`; the stub LLM receives the stored history.
  - A different ID is isolated.
  - List order changes with activity; only `id`, `title`, `updatedAt`; empty list.
  - Read existing (ordered `{ role, content }`) / unknown 404 / invalid 400, and the GET routes never call the model.
  - **Provider failure** -> 502 and counts, metadata and `updatedAt` unchanged, for an existing and a new ID.
  - Empty answer -> 502.
  - **DB write fails after a good answer -> 500, never 200.**
  - DB read fails -> 500 before the model.
  - Five 400 cases with no model call and no write.
  - DELETE semantics; health.
- `tests/dbUnavailable.test.js`: the memory server is **actually stopped** mid-run. Chat -> controlled 500 with no model call; list and read -> 500; validation is still 400.
- `tests/repository.test.js`:
  - A shared `createdAt` keeps user before assistant through `_id`.
  - Messages inserted out of order are sorted by `createdAt`, then `_id`.
  - Projection returns only `{ role, content }` for the requested ID.
  - `$setOnInsert` keeps the title while `updatedAt` moves.
  - Title helper; list mapping; null for an unknown ID; the compound index exists; schema enum and required fields.
- `tests/config.test.js`: env validation (`MONGO_URI` required), URI logging without credentials, message building, hard timeout, redaction.

Client, `npm test` (33 tests): the 02 reducer and API tests adapted to the new record shape, plus `tests/history.test.js` (list loading replaces the untouched start-up chat, keeps typed local chats, lazy message loading, sending blocked until loaded, 404 vs 500 handling, persisted flag, and the GET helpers).

## Tested scenarios (live Gemini + local MongoDB)

| Brief scenario | Expected | Evidence | Observed |
|---|---|---|---|
| Fresh ID, successful first turn | 1 conversation, 2 messages | #1, [`db-01`](evidence/db-01-after-first-turn.txt) | mongosh: `conversations: 1, messages: 2`; log `upsert ... inserted (title set)`, `insert messages=2` |
| Second turn, same ID | Same metadata, 4 messages | #2, [`db-02`](evidence/db-02-after-second-turn.txt) | `conversations: 1, messages: 4`; same title and `createdAt`, later `updatedAt`; reply "You said you prefer JavaScript." |
| Restart backend, reuse ID | Stored history informs response | #3, [`db-03`](evidence/db-03-after-restart-turn.txt) | Process killed (SIGTERM, port refused) and a new PID started; `[db] history ... messages=4`, model input 6 messages; reply `console.log("Hello, World!")` in JavaScript |
| Different ID | No messages from first conversation | #4 | B's input `system,user`, no JavaScript in previews; "You haven't mentioned a preferred programming language in our conversation yet!" |
| List conversations | Correct titles, latest first | #5, #7 | `[B, A]`, then after new activity on A, `[A, B]`; titles are the first prompts |
| Read existing / unknown | Ordered messages / 404 | #8, #9 (+#10 invalid -> 400) | 8 messages alternating user/assistant with only role and content; unknown -> 404 `Conversation not found` |
| Provider failure | No new turn written | #13, #14, [`db-05`](evidence/db-05-after-provider-failure.txt) | Separate process with `GEMINI_MODEL=gemini-model-that-does-not-exist`: real Gemini 404 -> 502 for existing A (history of 8 was read) and new C; mongosh counts unchanged (2 / 10, A still 8, no C) |
| Database unavailable | Controlled 500, no false success | #17-#22, [`db-07`](evidence/db-07-outage-db-before-kill.txt) | A private throwaway `mongod` (port 27399) served a successful turn and was then killed; chat/list/read -> 500 `Database operation failed`; no `[llm] input` logged; `/health` -> `database: disconnected`; starting a server against the dead URI exits with code 1. The shared MongoDB on 27017 was not touched |
| Invalid input | 400 | #10-#12, [`db-04`](evidence/db-04-after-invalid-requests.txt) | Missing ID / blank prompt -> 400; nothing written for C |
| DELETE semantics (optional route) | 204, removes metadata + messages | #15-#16, [`db-06`](evidence/db-06-after-delete-b.txt) | `[db] delete ... conversations=1 messages=2`; B read -> 404; A intact |

<!-- EVIDENCE:START -->

Live run: 2026-12-22T06:22:33.208Z, model `gemini-2.5-flash`, local MongoDB 8.0 (`w3_tutor_memory`), 22 steps across 5 server processes. Generated by `server/scripts/live-evidence.js`.

| # | Scenario | Brief row / purpose | HTTP | Model input (roles) | DB after (conv / msgs) | Result | Checks |
|---|---|---|---|---|---|---|---|
| 1 | Fresh ID A: first turn | Fresh ID, successful first turn: one conversation and two message docu... | 200 | 2: system,user | 1 / 2 | Got it! JavaScript is a fantastic language to learn. Since you've set your preference, whenever you ... | 4/4 pass |
| 2 | Same ID A: second turn | Second turn with same ID: same metadata, four message documents | 200 | 4: system,user,assistant,user | 1 / 4 | You said you prefer JavaScript. | 4/4 pass |
| 3 | After restart: reuse ID A | Restart backend and reuse ID: previously stored history informs respon... | 200 | 6: system,user,assistant,user,assistant,user | 1 / 6 | Here is a one-line "Hello, World!" in JavaScript: ```javascript console.log("Hello, World!"); ``` | 4/4 pass |
| 4 | Different ID B asks about A's information | Send different ID: no messages from first conversation in context | 200 | 2: system,user | - | You haven't mentioned a preferred programming language in our conversation yet! | 3/3 pass |
| 5 | List conversations (B was active last) | List conversations: correct titles, latest activity first | 200 | (no model call) | - | 7c2e9d4f: Which programming language did I say I prefer? Answer in one sentence.; 0b6f3c1e: My prefe... | 4/4 pass |
| 6 | New activity on A | List conversations: latest activity first (setup) | 200 | 8: system,user,assistant,user,assistant,user,assistant,user | - | A closure is a function that remembers and has access to variables in its outer scope, even after th... | 1/1 pass |
| 7 | List conversations again (A now most recent) | List conversations: latest activity first | 200 | (no model call) | - | 0b6f3c1e: My preferred language is JavaScript. Please use it for examples in this chat.; 7c2e9d4f: W... | 1/1 pass |
| 8 | Read existing conversation A | Read existing conversation: ordered messages | 200 | (no model call) | - | 8 messages: uauauaua | 4/4 pass |
| 9 | Read unknown conversation | Read unknown conversation: HTTP 404 | 404 | (no model call) | - | Conversation not found | - |
| 10 | Read with invalid ID | ID validation on read: HTTP 400 | 400 | (no model call) | - | Invalid conversation ID | - |
| 11 | Missing conversationId | Invalid input: HTTP 400 | 400 | (no model call) | - | Invalid request body | - |
| 12 | Empty prompt | Invalid input: HTTP 400 (nothing written) | 400 | (no model call) | 2 / 10 | Invalid request body | 1/1 pass |
| 13 | Provider failure on existing conversation A | Provider failure: no new successful turn written | 502 | 10: system,user,assistant,user,assistant,user,assistant,user,assistant,user | - | AI service failed to produce a response. Please try again later. | 3/3 pass |
| 14 | Provider failure on brand-new conversation C | Provider failure: no new successful turn written | 502 | 2: system,user | 2 / 10 | AI service failed to produce a response. Please try again later. | 1/1 pass |
| 15 | DELETE conversation B | Optional DELETE route: removes metadata + messages (204) | 204 | (no model call) | 1 / 8 | (no body) | 2/2 pass |
| 16 | Read deleted conversation B | After DELETE: HTTP 404 | 404 | (no model call) | - | Conversation not found | - |
| 17 | Outage server: successful turn while its database is up | Database unavailable (setup): works while MongoDB is up | 200 | 2: system,user | 1 / 2 | Got it! JavaScript is a fantastic language to learn. Since you've set your preference, whenever you ... | 1/1 pass |
| 18 | Database unavailable: chat | Database unavailable: controlled HTTP 500; no false success | 500 | (no model call) | - | Database operation failed. Please try again later. | 3/3 pass |
| 19 | Database unavailable: list | Database unavailable: controlled HTTP 500 | 500 | (no model call) | - | Database operation failed. Please try again later. | - |
| 20 | Database unavailable: read messages | Database unavailable: controlled HTTP 500 | 500 | (no model call) | - | Database operation failed. Please try again later. | - |
| 21 | Database unavailable: health | Process still alive, reports the database state | 200 | (no model call) | - | {"status":"ok","database":"disconnected"} | 1/1 pass |
| 22 | Startup with MongoDB down | Database unavailable at boot: server refuses to start (no false availa... | exit 1 | (no model call) | - | (no body) | 1/1 pass |

<details><summary>Full requests and responses (live)</summary>

##### 1. Fresh ID A: first turn - HTTP 200

```bash
curl -s -X POST http://localhost:4303/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01","prompt":"My preferred language is JavaScript. Please use it for examples in this chat."}'
```

```json
{
  "conversationId": "0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01",
  "response": "Got it! JavaScript is a fantastic language to learn. \n\nSince you've set your preference, whenever you need an example or have a coding question, I'll use JavaScript to help explain things clearly. \n\nWhat would you like to learn or work on today?"
}
```

Model input: 2 messages (`system, user`), history loaded from MongoDB: 0.

Database after the step (mongosh): 1 conversation(s), 2 message(s).

Checks: PASS model input roles = system,user; PASS DB: 1 conversation, 2 messages; PASS log: upsert inserted the metadata; PASS log: 2 messages inserted

##### 2. Same ID A: second turn - HTTP 200

```bash
curl -s -X POST http://localhost:4303/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01","prompt":"Which programming language did I say I prefer? Answer in one sentence."}'
```

```json
{
  "conversationId": "0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01",
  "response": "You said you prefer JavaScript."
}
```

Model input: 4 messages (`system, user, assistant, user`), history loaded from MongoDB: 2.

Database after the step (mongosh): 1 conversation(s), 4 message(s).

Checks: PASS model input roles = system,user,assistant,user; PASS answer recalls JavaScript from the stored history; PASS DB: still 1 conversation, now 4 messages; PASS log: upsert matched, title kept

##### 3. After restart: reuse ID A - HTTP 200

```bash
curl -s -X POST http://localhost:4303/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01","prompt":"Show a one-line hello world in the language I prefer."}'
```

```json
{
  "conversationId": "0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01",
  "response": "Here is a one-line \"Hello, World!\" in JavaScript:\n\n```javascript\nconsole.log(\"Hello, World!\");\n```"
}
```

Model input: 6 messages (`system, user, assistant, user, assistant, user`), history loaded from MongoDB: 4.

Database after the step (mongosh): 1 conversation(s), 6 message(s).

Checks: PASS model input roles = system,user,assistant,user,assistant,user; PASS model input history = 4 messages loaded from MongoDB; PASS answer is JavaScript (console.log), so the stored preference was used; PASS log: 4 messages read from MongoDB

##### 4. Different ID B asks about A's information - HTTP 200

```bash
curl -s -X POST http://localhost:4303/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"7c2e9d4f-1b3a-4c6d-8e7f-9a0b1c2d3e02","prompt":"Which programming language did I say I prefer? Answer in one sentence."}'
```

```json
{
  "conversationId": "7c2e9d4f-1b3a-4c6d-8e7f-9a0b1c2d3e02",
  "response": "You haven't mentioned a preferred programming language in our conversation yet!"
}
```

Model input: 2 messages (`system, user`), history loaded from MongoDB: 0.

Checks: PASS model input roles = system,user; PASS answer does not know JavaScript; PASS no message of A in B's model input

##### 5. List conversations (B was active last) - HTTP 200

```bash
curl -s http://localhost:4303/api/conversations
```

```json
[
  {
    "id": "7c2e9d4f-1b3a-4c6d-8e7f-9a0b1c2d3e02",
    "title": "Which programming language did I say I prefer? Answer in one sentence.",
    "updatedAt": "2026-12-22T06:22:10.748Z"
  },
  {
    "id": "0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01",
    "title": "My preferred language is JavaScript. Please use it for examples in this chat.",
    "updatedAt": "2026-12-22T06:22:08.979Z"
  }
]
```

Checks: PASS order = [B, A]; PASS titles are the first prompts (A: JavaScript statement, B: the question); PASS items have exactly id, title, updatedAt; PASS no model call for the list route

##### 6. New activity on A - HTTP 200

```bash
curl -s -X POST http://localhost:4303/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01","prompt":"Thanks! In one sentence, what is a closure?"}'
```

```json
{
  "conversationId": "0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01",
  "response": "A closure is a function that remembers and has access to variables in its outer scope, even after that outer function has finished executing. \n\n```javascript\nfunction outer() {\n  let message = \"Hello\";\n  return function inner() { console.log(message); };\n}\n```"
}
```

Model input: 8 messages (`system, user, assistant, user, assistant, user, assistant, user`), history loaded from MongoDB: 6.

Checks: PASS model input roles = system,user,assistant,user,assistant,user,assistant,user

##### 7. List conversations again (A now most recent) - HTTP 200

```bash
curl -s http://localhost:4303/api/conversations
```

```json
[
  {
    "id": "0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01",
    "title": "My preferred language is JavaScript. Please use it for examples in this chat.",
    "updatedAt": "2026-12-22T06:22:12.041Z"
  },
  {
    "id": "7c2e9d4f-1b3a-4c6d-8e7f-9a0b1c2d3e02",
    "title": "Which programming language did I say I prefer? Answer in one sentence.",
    "updatedAt": "2026-12-22T06:22:10.748Z"
  }
]
```

Checks: PASS order = [A, B]

##### 8. Read existing conversation A - HTTP 200

```bash
curl -s http://localhost:4303/api/conversations/0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01/messages
```

```json
{
  "conversationId": "0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01",
  "messages": [
    {
      "role": "user",
      "content": "My preferred language is JavaScript. Please use it for examples in this chat."
    },
    {
      "role": "assistant",
      "content": "Got it! JavaScript is a fantastic language to learn. \n\nSince you've set your preference, whenever you need an example or have a coding question, I'll use JavaScript to help explain things clearly. \n\nWhat would you like to learn or work on today?"
    },
    {
      "role": "user",
      "content": "Which programming language did I say I prefer? Answer in one sentence."
    },
    {
      "role": "assistant",
      "content": "You said you prefer JavaScript."
    },
    {
      "role": "user",
      "content": "Show a one-line hello world in the language I prefer."
    },
    {
      "role": "assistant",
      "content": "Here is a one-line \"Hello, World!\" in JavaScript:\n\n```javascript\nconsole.log(\"Hello, World!\");\n```"
    },
    {
      "role": "user",
      "content": "Thanks! In one sentence, what is a closure?"
    },
    {
      "role": "assistant",
      "content": "A closure is a function that remembers and has access to variables in its outer scope, even after that outer function has finished executing. \n\n```javascript\nfunction outer() {\n  let message = \"Hello\";\n  return function inner() { console.log(message); };\n}\n```"
    }
  ]
}
```

Checks: PASS 8 messages, roles alternate user/assistant; PASS first message is the first prompt; PASS only role and content per message; PASS no model call for the read route

##### 9. Read unknown conversation - HTTP 404

```bash
curl -s http://localhost:4303/api/conversations/unknown-conversation-id/messages
```

```json
{
  "error": "Conversation not found"
}
```

##### 10. Read with invalid ID - HTTP 400

```bash
curl -s http://localhost:4303/api/conversations/bad%20id/messages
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

##### 11. Missing conversationId - HTTP 400

```bash
curl -s -X POST http://localhost:4303/api/tutor/chat \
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

##### 12. Empty prompt - HTTP 400

```bash
curl -s -X POST http://localhost:4303/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"c3d4e5f6-0718-4a29-8b3c-4d5e6f7a8b03","prompt":"  "}'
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

Database after the step (mongosh): 2 conversation(s), 10 message(s).

Checks: PASS DB unchanged: 2 conversations, 10 messages, nothing for C

##### 13. Provider failure on existing conversation A - HTTP 502

```bash
curl -s -X POST http://localhost:4313/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01","prompt":"Explain hoisting in one sentence."}'
```

```json
{
  "error": "AI service failed to produce a response. Please try again later."
}
```

Model input: 10 messages (`system, user, assistant, user, assistant, user, assistant, user, assistant, user`), history loaded from MongoDB: 8.

Checks: PASS log: history was read (8 messages); PASS log: genuine Gemini 404 for the invalid model; PASS log: turn NOT written

##### 14. Provider failure on brand-new conversation C - HTTP 502

```bash
curl -s -X POST http://localhost:4313/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"c3d4e5f6-0718-4a29-8b3c-4d5e6f7a8b03","prompt":"My preferred language is JavaScript. Please use it for examples in this chat."}'
```

```json
{
  "error": "AI service failed to produce a response. Please try again later."
}
```

Model input: 2 messages (`system, user`), history loaded from MongoDB: 0.

Database after the step (mongosh): 2 conversation(s), 10 message(s).

Checks: PASS DB unchanged: 2 conversations, 10 messages, A still 8

##### 15. DELETE conversation B - HTTP 204

```bash
curl -i -X DELETE http://localhost:4303/api/tutor/conversations/7c2e9d4f-1b3a-4c6d-8e7f-9a0b1c2d3e02
```

```json
(204 No Content)
```

Database after the step (mongosh): 1 conversation(s), 8 message(s).

Checks: PASS log: 1 conversation + 2 messages deleted; PASS DB: only A remains with 8 messages

##### 16. Read deleted conversation B - HTTP 404

```bash
curl -s http://localhost:4303/api/conversations/7c2e9d4f-1b3a-4c6d-8e7f-9a0b1c2d3e02/messages
```

```json
{
  "error": "Conversation not found"
}
```

##### 17. Outage server: successful turn while its database is up - HTTP 200

```bash
curl -s -X POST http://localhost:4323/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"d4e5f6a7-1829-4b3a-9c4d-5e6f7a8b9c04","prompt":"My preferred language is JavaScript. Please use it for examples in this chat."}'
```

```json
{
  "conversationId": "d4e5f6a7-1829-4b3a-9c4d-5e6f7a8b9c04",
  "response": "Got it! JavaScript is a fantastic language to learn. \n\nSince you've set your preference, whenever you need help with loops, functions, arrays, or anything else, I'll use JavaScript for our code examples. \n\nWhat would you like to work on today?"
}
```

Model input: 2 messages (`system, user`), history loaded from MongoDB: 0.

Database after the step (mongosh): 1 conversation(s), 2 message(s).

Checks: PASS private DB: 1 conversation, 2 messages

##### 18. Database unavailable: chat - HTTP 500

```bash
curl -s -X POST http://localhost:4323/api/tutor/chat \
  -H 'Content-Type: application/json' \
  -d '{"conversationId":"d4e5f6a7-1829-4b3a-9c4d-5e6f7a8b9c04","prompt":"Which programming language did I say I prefer? Answer in one sentence."}'
```

```json
{
  "error": "Database operation failed. Please try again later."
}
```

Checks: PASS body is the controlled database error; PASS no model call (history read failed first); PASS log: read history failed -> 500

##### 19. Database unavailable: list - HTTP 500

```bash
curl -s http://localhost:4323/api/conversations
```

```json
{
  "error": "Database operation failed. Please try again later."
}
```

##### 20. Database unavailable: read messages - HTTP 500

```bash
curl -s http://localhost:4323/api/conversations/d4e5f6a7-1829-4b3a-9c4d-5e6f7a8b9c04/messages
```

```json
{
  "error": "Database operation failed. Please try again later."
}
```

##### 21. Database unavailable: health - HTTP 200

```bash
curl -s http://localhost:4323/health
```

```json
{
  "status": "ok",
  "database": "disconnected"
}
```

Checks: PASS database is not 'connected'

##### 22. Startup with MongoDB down - exit 1

```text
WARN  [db] MongoDB disconnected
ERROR [db] cannot connect to MongoDB 127.0.0.1:27399/w3_tutor_memory_outage: connect ECONNREFUSED 127.0.0.1:27399. Is mongod running?
```

</details>

<!-- EVIDENCE:END -->

Files: [`evidence/transcript-live.json`](evidence/transcript-live.json) (each request, response, model-input trace, DB counts and checks), [`evidence/server-log-live.txt`](evidence/server-log-live.txt) (real logs of all 5 server processes, with PIDs, restart, outage), `evidence/db-01` ... `db-08-final.txt`, [`evidence/db-indexes.txt`](evidence/db-indexes.txt).

### Bonus: chats reopen after a browser refresh

`client/` is the Assignment 02 UI with the history routes added. On page load it calls `GET /api/conversations` and fills the sidebar with the saved chats (most recent first, titles from MongoDB). If no chat has been typed into yet, it opens the most recent one. A saved chat's messages are loaded with `GET /api/conversations/:id/messages` when it is first opened, and Send stays disabled until they arrive. New chats still get `crypto.randomUUID()` and appear as "not saved yet" until their first successful turn. "Delete from database" calls DELETE for the selected ID. The `×` only hides a chat in this tab, and a saved chat comes back after a refresh. Every rule from 02 still applies (lock while pending, route by origin ID, no fabricated replies).

<!-- UI-EVIDENCE:START -->

UI run: 2026-12-22T06:22:47.122Z, Chromium via Playwright, real server + MongoDB + Gemini. Generated by `client/scripts/live-evidence.js`.

| # | Scenario | Checks | Screenshot |
|---|---|---|---|
| 1 | Open the page: saved chats load from MongoDB | 4/4 pass | [png](evidence/screenshots/ui-01-saved-chat-reopened-on-load.png) |
| 2 | New chat: two turns (Python) | 4/4 pass | [png](evidence/screenshots/ui-02-new-python-chat.png) |
| 3 | Refresh the browser: chats reopen | 4/4 pass | [png](evidence/screenshots/ui-03-after-refresh-chats-reopened.png) |
| 4 | Open chat A and continue it | 4/4 pass | [png](evidence/screenshots/ui-04-chat-a-continued.png) |
| 5 | Delete the Python chat from the database and refresh | 2/2 pass | [png](evidence/screenshots/ui-05-after-delete-and-refresh.png) |

| Seq | Method | URL | conversationId in body | Status |
|---|---|---|---|---|
| 1 | GET | /api/conversations | - | 200 |
| 2 | GET | /api/conversations | - | 200 |
| 3 | GET | /api/conversations/0b6f3c1e.../messages | - | 200 |
| 4 | POST | /api/tutor/chat | c9daf028-4cbe-4bc6-b0b3-df3a61ad47ac | 200 |
| 5 | POST | /api/tutor/chat | c9daf028-4cbe-4bc6-b0b3-df3a61ad47ac | 200 |
| 6 | GET | /api/conversations | - | 200 |
| 7 | GET | /api/conversations | - | 200 |
| 8 | GET | /api/conversations/c9daf028.../messages | - | 200 |
| 9 | GET | /api/conversations/0b6f3c1e.../messages | - | 200 |
| 10 | POST | /api/tutor/chat | 0b6f3c1e-7a2d-4e59-9c11-5a1d2e3f4a01 | 200 |
| 11 | DELETE | /api/tutor/conversations/c9daf028... | - | 204 |
| 12 | GET | /api/conversations | - | 200 |
| 13 | GET | /api/conversations | - | 200 |
| 14 | GET | /api/conversations/0b6f3c1e.../messages | - | 200 |

<details><summary>UI checks</summary>

##### 1. Open the page: saved chats load from MongoDB

- PASS GET /api/conversations -> 200
- PASS conversation A listed and active
- PASS GET /api/conversations/<A>/messages -> 200
- PASS A's 8 stored messages are shown

##### 2. New chat: two turns (Python)

Reply: Tutor You said you prefer Python.

- PASS both requests use the new chat's UUID
- PASS reply recalls Python
- PASS server model input had 4 messages on the second turn
- PASS sidebar marks the chat as saved

##### 3. Refresh the browser: chats reopen

- PASS GET /api/conversations after reload -> 200
- PASS 2 saved chats listed, most recent (Python) first
- PASS most recent chat reopened with the same UUID
- PASS its 4 messages restored from GET .../messages

##### 4. Open chat A and continue it

Reply: Tutor You said your preferred programming language is JavaScript.

- PASS A's 8 messages restored before sending
- PASS request uses A's ID
- PASS server sent 8 history messages + system + current (10)
- PASS reply says JavaScript

##### 5. Delete the Python chat from the database and refresh

- PASS DELETE /api/tutor/conversations/<id> -> 204
- PASS after refresh only conversation A is listed

</details>

<!-- UI-EVIDENCE:END -->

| Saved chat reopened on load | After refresh: both chats back | Reopened chat A continued |
|---|---|---|
| ![](evidence/screenshots/ui-01-saved-chat-reopened-on-load.png) | ![](evidence/screenshots/ui-03-after-refresh-chats-reopened.png) | ![](evidence/screenshots/ui-04-chat-a-continued.png) |

UI files: [`evidence/ui-transcript-live.json`](evidence/ui-transcript-live.json), [`evidence/server-log-ui-live.txt`](evidence/server-log-ui-live.txt), [`evidence/screenshots/`](evidence/screenshots/).

## Design decisions

- **Copied the 01 Map server and replaced only the storage.** The routes, validation, prompt, timeout and trace are the same. `memory/` became `repositories/conversationRepository.js`, and the tutor service now `await`s it. The stateless and array stages stay in 01.
- **One shared `createdAt` per pair, taken at save time.** This follows the brief's `_id` tie-breaker. It also keeps a turn's user and assistant messages adjacent if two turns overlap, which would not happen if the user message were timestamped when the request arrived. `insertMany` keeps the explicit `createdAt` (tested).
- **`$setOnInsert` for the title, with no explicit `$set`.** Mongoose's `timestamps` adds `updatedAt` to `$set` and `createdAt` to `$setOnInsert` on upserts (checked in the Mongoose docs), so the list order follows the latest activity.
- **Distinct error types.** `DatabaseError` (500) is raised only in the repository and `UpstreamError` (502) only around `llm.invoke`, so an outage is never reported as an AI failure. A write failure after a good answer still returns 500, and the answer is dropped.
- **`bufferCommands: false` and a 5 s server-selection timeout.** Requests fail in seconds with a clear 500 instead of hanging. The server also refuses to start without a database, so it never looks available when it is not.
- **Existence check for 404.** `GET .../messages` checks the `Conversation` document, so an existing conversation with zero messages (the partial-write case) returns 200 with `[]` and not 404.
- **Database outage evidence without touching shared infrastructure.** Other jobs use the Homebrew MongoDB, so the outage uses a private `mongod` on its own port and data directory, which is then killed.

## Rubric mapping

| Criterion (marks) | Where it is satisfied |
|---|---|
| Required features and correct history selection (30) | Unchanged chat contract plus list/read routes (`routes/tutorRoutes.js`, `controllers/conversationsController.js`); per-ID history query (#3, #4, #8) |
| Memory implementation and LLM context assembly (25) | `repositories/conversationRepository.js` (async lean projected query, sort `createdAt, _id`, upsert with `$setOnInsert`, `insertMany` of the pair); `services/tutorService.js` (system + history + current prompt once); transformation explained above |
| Isolation and persistence/state behaviour (20) | Restart persistence (#3), ID isolation (#4), list order (#5/#7), bonus UI reopening after refresh |
| Validation, failure handling and safe test data (15) | 400/404/502/500 kept distinct; provider failure writes nothing (#13-#14 + tests); DB down -> controlled 500 (#18-#22 + `dbUnavailable.test.js`); synthetic data only |
| Tests, code quality and documentation (10) | 39 server tests (mongodb-memory-server) + 33 client tests; Map tests replaced; non-atomicity, ownership and limits documented here |
