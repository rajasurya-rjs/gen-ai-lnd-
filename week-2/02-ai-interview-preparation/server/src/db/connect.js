import mongoose from "mongoose";

/**
 * Connects Mongoose once at startup. `serverSelectionTimeoutMS` keeps a
 * missing MongoDB from hanging the process; `bufferCommands: false` makes a
 * query fail fast (-> HTTP 500) instead of queueing while disconnected.
 */
export async function connectDatabase(uri, { logger, serverSelectionTimeoutMS = 5000 } = {}) {
  mongoose.set("bufferCommands", false);
  await mongoose.connect(uri, { serverSelectionTimeoutMS });
  logger?.info(`[db] connected to MongoDB database "${mongoose.connection.name}"`);
  mongoose.connection.on("disconnected", () => logger?.warn("[db] MongoDB disconnected"));
  mongoose.connection.on("reconnected", () => logger?.info("[db] MongoDB reconnected"));
  return mongoose.connection;
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
}
