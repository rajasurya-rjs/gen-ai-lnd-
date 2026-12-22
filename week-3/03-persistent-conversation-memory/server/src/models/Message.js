import mongoose from "mongoose";

/**
 * One chat message. `conversationId` is a string reference to Conversation._id.
 * MongoDB does not enforce it as a foreign key; the repository writes both sides.
 */
const messageSchema = new mongoose.Schema(
  {
    conversationId: { type: String, ref: "Conversation", required: true },
    role: { type: String, enum: ["user", "assistant"], required: true },
    content: { type: String, required: true },
  },
  { timestamps: true, versionKey: false, bufferCommands: false }
);

// History retrieval: all messages of one conversation in chronological order,
// with _id as the deterministic tie-breaker when createdAt is equal.
messageSchema.index({ conversationId: 1, createdAt: 1, _id: 1 });

export const Message = mongoose.models.Message ?? mongoose.model("Message", messageSchema);
