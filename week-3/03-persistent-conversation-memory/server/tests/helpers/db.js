import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { connectDatabase } from "../../src/db/connect.js";
import { Conversation } from "../../src/models/Conversation.js";
import { Message } from "../../src/models/Message.js";

/**
 * Throwaway MongoDB for tests (mongodb-memory-server): no running MongoDB, no network
 * after the first binary download. Set MONGOMS_SYSTEM_BINARY=/path/to/mongod to reuse a
 * locally installed mongod instead of downloading one.
 */
export async function startTestDb() {
  const mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri("w3_tutor_memory_test");
  await connectDatabase(uri, { serverSelectionTimeoutMS: 1500 });
  return {
    mongod,
    uri,
    async reset() {
      await Promise.all([Conversation.deleteMany({}), Message.deleteMany({})]);
    },
    /** Simulates a backend restart: drop the connection and connect again to the same database. */
    async reconnect() {
      await mongoose.disconnect();
      await connectDatabase(uri, { serverSelectionTimeoutMS: 1500 });
    },
    async stop() {
      await mongoose.disconnect();
      await mongod.stop();
    },
  };
}

export async function counts(conversationId) {
  const filter = conversationId ? { conversationId } : {};
  const [conversations, messages] = await Promise.all([
    Conversation.countDocuments(conversationId ? { _id: conversationId } : {}),
    Message.countDocuments(filter),
  ]);
  return { conversations, messages };
}
