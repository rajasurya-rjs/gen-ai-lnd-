import { DatabaseError } from "../core/errors.js";
import { Conversation } from "../models/Conversation.js";
import { Message } from "../models/Message.js";

export const TITLE_MAX = 100;

/** First prompt, trimmed and cut to 100 characters (insert-only, never regenerated). */
export function titleFromPrompt(prompt) {
  return String(prompt).trim().slice(0, TITLE_MAX);
}

/**
 * MongoDB-backed conversation memory (replaces the RAM Map of Assignment 01).
 * Every operation is async and every driver error is wrapped in DatabaseError (HTTP 500),
 * so a database problem can never be mistaken for a provider failure (HTTP 502).
 */
export function createConversationRepository({ logger, now = () => new Date() } = {}) {
  const run = async (operation, fn) => {
    try {
      return await fn();
    } catch (err) {
      logger?.error(`[db] ${operation} failed: ${err.name}: ${err.message}`);
      throw new DatabaseError(operation, { cause: err });
    }
  };

  const repository = {
    /**
     * Stored history of ONE conversation, oldest first, as plain { role, content } records.
     * Lean query + projection: only the two fields the model needs leave the database.
     */
    async getHistory(conversationId) {
      const docs = await run("read history", () =>
        Message.find({ conversationId }, { _id: 0, role: 1, content: 1 }).sort({ createdAt: 1, _id: 1 }).lean()
      );
      const history = docs.map(({ role, content }) => ({ role, content }));
      logger?.info(`[db] history conversation=${conversationId} messages=${history.length}`);
      return history;
    },

    /**
     * Persists one successful turn. NOT atomic (no transaction):
     *   1. upsert the Conversation: $setOnInsert sets the title only when the document is created;
     *      Mongoose's timestamps add updatedAt to $set, so every turn touches updatedAt.
     *   2. insertMany([user, assistant]) with ordered:true and ONE shared createdAt; the user
     *      document is constructed first, so its ObjectId is smaller and the _id tie-breaker keeps
     *      user before assistant. A turn's pair also stays adjacent if two turns overlap.
     * If step 2 fails after step 1 succeeded, the conversation metadata exists with fewer messages;
     * the caller still returns 500, so the client never sees a false success.
     */
    async saveTurn(conversationId, userText, assistantText) {
      const savedAt = now();
      const upsert = await run("upsert conversation", () =>
        Conversation.updateOne({ _id: conversationId }, { $setOnInsert: { title: titleFromPrompt(userText) } }, { upsert: true })
      );
      logger?.info(`[db] upsert conversation=${conversationId} ${upsert.upsertedCount ? "inserted (title set)" : "matched (title kept, updatedAt touched)"}`);

      const inserted = await run("insert messages", () =>
        Message.insertMany(
          [
            { conversationId, role: "user", content: userText, createdAt: savedAt, updatedAt: savedAt },
            { conversationId, role: "assistant", content: assistantText, createdAt: savedAt, updatedAt: savedAt },
          ],
          { ordered: true }
        )
      );
      logger?.info(`[db] insert messages=${inserted.length} conversation=${conversationId} (user + assistant)`);
      return { created: upsert.upsertedCount === 1 };
    },

    /** Conversation list for the sidebar: most recently updated first. */
    async listConversations({ limit = 100 } = {}) {
      const docs = await run("list conversations", () =>
        Conversation.find({}, { title: 1, updatedAt: 1 }).sort({ updatedAt: -1, _id: 1 }).limit(limit).lean()
      );
      return docs.map((d) => ({ id: d._id, title: d.title, updatedAt: d.updatedAt.toISOString() }));
    },

    /** Messages of one conversation, or null if the conversation does not exist. */
    async getConversationMessages(conversationId) {
      const exists = await run("find conversation", () => Conversation.exists({ _id: conversationId }));
      if (!exists) return null;
      return repository.getHistory(conversationId);
    },

    /** Removes the conversation and its messages (idempotent). Also not atomic: messages first. */
    async deleteConversation(conversationId) {
      const messages = await run("delete messages", () => Message.deleteMany({ conversationId }));
      const conversation = await run("delete conversation", () => Conversation.deleteOne({ _id: conversationId }));
      logger?.info(`[db] delete conversation=${conversationId} conversations=${conversation.deletedCount} messages=${messages.deletedCount}`);
      return { deletedConversations: conversation.deletedCount, deletedMessages: messages.deletedCount };
    },
  };
  return repository;
}
