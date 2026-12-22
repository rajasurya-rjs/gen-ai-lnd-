// Seeds the brief's synthetic starter goal into MONGO_URI:
//   React | topics Hooks, Routing, Redux | deadline = 4 calendar days after today (UTC) | 1.5 h/day | Beginner
//
//   npm run seed            create or refresh the React goal (re-running moves the deadline to today + 4)
//   npm run seed -- --reset delete ALL StudyGoal and StudyPlan documents in this database first
import "dotenv/config";
import mongoose from "mongoose";
import StudyGoal from "../src/models/StudyGoal.js";
import StudyPlan from "../src/models/StudyPlan.js";
import { connectDB } from "../src/db/connect.js";
import { createLogger } from "../src/core/logger.js";
import { describeMongoUri } from "../src/config.js";

const logger = createLogger();
const uri = process.env.MONGO_URI;
if (!uri) {
  logger.error("Set MONGO_URI in server/.env (e.g. mongodb://127.0.0.1:27017/w2_studypilot)");
  process.exit(1);
}

/** Midnight UTC, `offsetDays` calendar days after today's UTC date. */
function utcDateOffset(offsetDays, now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offsetDays));
}

try {
  await connectDB(uri, logger);
  if (process.argv.includes("--reset")) {
    const plans = await StudyPlan.deleteMany({});
    const goals = await StudyGoal.deleteMany({});
    logger.info(`[seed] --reset removed ${goals.deletedCount} goal(s) and ${plans.deletedCount} plan(s) from ${describeMongoUri(uri)}`);
  }

  const seed = {
    subject: "React",
    topics: ["Hooks", "Routing", "Redux"],
    deadline: utcDateOffset(4),
    hoursPerDay: 1.5,
    proficiency: "Beginner",
    status: "active",
  };
  const goal = await StudyGoal.findOneAndUpdate({ subject: seed.subject }, seed, {
    upsert: true,
    returnDocument: "after",
    runValidators: true,
    setDefaultsOnInsert: true,
  });
  logger.info(`[seed] React goal ready: id=${goal._id} deadline=${goal.deadline.toISOString().slice(0, 10)} hoursPerDay=${goal.hoursPerDay} proficiency=${goal.proficiency}`);
  console.log(JSON.stringify(goal.toObject(), null, 2));
} catch (err) {
  logger.error(`[seed] failed: ${err.name}: ${err.message}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
