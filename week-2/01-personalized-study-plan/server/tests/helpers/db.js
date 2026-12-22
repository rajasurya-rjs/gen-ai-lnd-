import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import StudyGoal from "../../src/models/StudyGoal.js";
import StudyPlan from "../../src/models/StudyPlan.js";

/**
 * Throw-away MongoDB for one test file (mongodb-memory-server). No running
 * MongoDB, key or network is needed once the mongod binary is cached; set
 * MONGOMS_SYSTEM_BINARY=/path/to/mongod to reuse a local install instead.
 */
export async function startTestDb() {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri(), { dbName: "w2_studypilot_test", serverSelectionTimeoutMS: 2000 });
  await Promise.all([StudyGoal.init(), StudyPlan.init()]);
  return {
    mongod,
    async clear() {
      await Promise.all([StudyGoal.deleteMany({}), StudyPlan.deleteMany({})]);
    },
    async stop() {
      await mongoose.disconnect();
      await mongod.stop();
    },
  };
}

export { StudyGoal, StudyPlan };

/** Midnight UTC `offsetDays` calendar days after `now`'s UTC date. */
export function utcDay(now, offsetDays) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offsetDays));
}

/** The brief's synthetic React goal, deadline = today + 4 (UTC). */
export function reactGoal(now, overrides = {}) {
  return StudyGoal.create({
    subject: "React",
    topics: ["Hooks", "Routing", "Redux"],
    deadline: utcDay(now, 4),
    hoursPerDay: 1.5,
    proficiency: "Beginner",
    ...overrides,
  });
}
