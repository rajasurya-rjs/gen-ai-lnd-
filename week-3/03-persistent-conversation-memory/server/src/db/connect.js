import mongoose from "mongoose";
import { Conversation } from "../models/Conversation.js";
import { Message } from "../models/Message.js";

/**
 * Connects the default mongoose connection and makes sure the indexes exist
 * (including the { conversationId, createdAt, _id } history index) before serving.
 * Models use bufferCommands:false, so if MongoDB is unreachable later, queries fail
 * fast and the API answers with a controlled 500 instead of hanging.
 */
export async function connectDatabase(uri, { logger, serverSelectionTimeoutMS = 5000 } = {}) {
  const connection = mongoose.connection;
  connection.on("disconnected", () => logger?.warn("[db] MongoDB disconnected"));
  connection.on("reconnected", () => logger?.info("[db] MongoDB reconnected"));
  connection.on("error", (err) => logger?.error(`[db] MongoDB connection error: ${err.message}`));

  await mongoose.connect(uri, { serverSelectionTimeoutMS });
  await Promise.all([Conversation.init(), Message.init()]);
  return connection;
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
}
