// Seeds synthetic interview profiles (no AI call, no real candidate data).
//   npm run seed            -> upsert the seed profiles (idempotent)
//   npm run seed -- --reset -> delete all profiles, practice sets and reviews first
import "dotenv/config";
import mongoose from "mongoose";
import { connectDatabase } from "../src/db/connect.js";
import { createLogger } from "../src/core/logger.js";
import { InterviewProfile } from "../src/models/InterviewProfile.js";
import { PracticeSet } from "../src/models/PracticeSet.js";
import { AnswerReview } from "../src/models/AnswerReview.js";

// Three Frontend profiles share role and topics and differ only in level, so the
// generated question sets can be compared for difficulty. The Backend profile is
// a different role, to show that questions follow the saved role and topics.
const SEED_PROFILES = [
  { role: "Frontend Developer", experienceLevel: "Intermediate", topics: ["JavaScript", "React", "Browser APIs"] },
  { role: "Frontend Developer", experienceLevel: "Beginner", topics: ["JavaScript", "React", "Browser APIs"] },
  { role: "Frontend Developer", experienceLevel: "Advanced", topics: ["JavaScript", "React", "Browser APIs"] },
  { role: "Backend Developer", experienceLevel: "Beginner", topics: ["Node.js", "Express", "MongoDB"] },
];

const uri = process.env.MONGO_URI;
if (!uri) {
  console.error("Set MONGO_URI in server/.env (see .env.example).");
  process.exit(1);
}

const logger = createLogger();
try {
  await connectDatabase(uri, { logger });
  if (process.argv.includes("--reset")) {
    const [p, s, r] = await Promise.all([InterviewProfile.deleteMany({}), PracticeSet.deleteMany({}), AnswerReview.deleteMany({})]);
    logger.info(`[seed] reset: removed ${p.deletedCount} profiles, ${s.deletedCount} practice sets, ${r.deletedCount} reviews`);
  }
  for (const seed of SEED_PROFILES) {
    const result = await InterviewProfile.updateOne(
      { role: seed.role, experienceLevel: seed.experienceLevel },
      { $setOnInsert: seed },
      { upsert: true, runValidators: true }
    );
    logger.info(`[seed] ${result.upsertedCount ? "inserted" : "exists  "} ${seed.role} / ${seed.experienceLevel} / ${seed.topics.join(", ")}`);
  }
  const profiles = await InterviewProfile.find().sort({ createdAt: 1 }).lean();
  for (const p of profiles) logger.info(`[seed] ${p._id}  ${p.role} (${p.experienceLevel})  topics=[${p.topics.join(", ")}]`);
} catch (err) {
  logger.error(`[seed] failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
