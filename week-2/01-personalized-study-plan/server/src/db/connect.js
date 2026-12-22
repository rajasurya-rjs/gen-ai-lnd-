import mongoose from "mongoose";
import { describeMongoUri } from "../config.js";

/**
 * Connects the default mongoose connection (used by the StudyGoal / StudyPlan
 * models) and makes sure the model indexes exist. Kept out of the app factory
 * so tests can connect to an in-memory MongoDB instead.
 */
export async function connectDB(uri, logger) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  // Wait for index builds (incl. the unique previewId index used for duplicate-confirm protection).
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  logger?.info(`[db] MongoDB connected: ${describeMongoUri(uri)} (db: ${mongoose.connection.name})`);
  return mongoose.connection;
}

export async function disconnectDB() {
  await mongoose.disconnect();
}
