import mongoose from "mongoose";

// Fail fast instead of silently queueing queries for 10 s when MongoDB is
// unreachable: a lost database must surface as an immediate HTTP 500.
mongoose.set("bufferCommands", false);

export async function connectDatabase(uri, { logger } = {}) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  // Build the indexes declared in the schemas (including the partial unique
  // index that allows only one approved review per submission).
  await Promise.all(Object.values(mongoose.models).map((model) => model.syncIndexes()));
  logger?.info(`[db] connected to database "${mongoose.connection.name}"`);
  return mongoose.connection;
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
}
