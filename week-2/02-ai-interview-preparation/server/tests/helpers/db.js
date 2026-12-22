import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { InterviewProfile } from "../../src/models/InterviewProfile.js";
import { PracticeSet } from "../../src/models/PracticeSet.js";
import { AnswerReview } from "../../src/models/AnswerReview.js";

/**
 * In-memory MongoDB for tests: no running MongoDB, no network after the first
 * mongod download. Set MONGOMS_SYSTEM_BINARY=/path/to/mongod to reuse a local binary.
 */
export async function startTestDatabase() {
  const mongod = await MongoMemoryServer.create();
  mongoose.set("bufferCommands", false);
  await mongoose.connect(mongod.getUri(), { dbName: "w2_interview_prep_test" });
  await Promise.all([InterviewProfile.init(), PracticeSet.init(), AnswerReview.init()]);
  return {
    /** Closes the real connection (simulates MongoDB going away mid-run). */
    async disconnect() {
      await mongoose.disconnect();
    },
    async reconnect() {
      await mongoose.connect(mongod.getUri(), { dbName: "w2_interview_prep_test" });
    },
    async clear() {
      await Promise.all([InterviewProfile.deleteMany({}), PracticeSet.deleteMany({}), AnswerReview.deleteMany({})]);
    },
    async stop() {
      await mongoose.disconnect();
      await mongod.stop();
    },
  };
}

export const counts = async () => ({
  profiles: await InterviewProfile.countDocuments(),
  practiceSets: await PracticeSet.countDocuments(),
  reviews: await AnswerReview.countDocuments(),
});

export async function createProfile(overrides = {}) {
  return InterviewProfile.create({ role: "Frontend Developer", experienceLevel: "Intermediate", topics: ["JavaScript", "React", "Browser APIs"], ...overrides });
}
