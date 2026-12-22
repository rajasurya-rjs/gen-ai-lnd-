import mongoose from "mongoose";

/**
 * Conversation metadata. `_id` IS the client's conversation ID (a string such as a UUID),
 * so the chat API contract does not change. Created by an upsert on the first successful turn.
 * The ID only partitions history: it does not establish who owns the conversation.
 */
const conversationSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    title: { type: String, required: true, trim: true, maxlength: 100 },
  },
  { timestamps: true, versionKey: false, bufferCommands: false }
);

// Supports GET /api/conversations (most recently updated first, _id as tie-breaker).
conversationSchema.index({ updatedAt: -1, _id: 1 });

export const Conversation = mongoose.models.Conversation ?? mongoose.model("Conversation", conversationSchema);
