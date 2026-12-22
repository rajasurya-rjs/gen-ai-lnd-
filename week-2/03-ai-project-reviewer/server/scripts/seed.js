// Resets the configured database and inserts the mock rubric plus three synthetic submissions.
// Usage: npm run seed   (uses MONGO_URI from .env; never touches any other database)
import "dotenv/config";
import mongoose from "mongoose";
import { connectDatabase, disconnectDatabase } from "../src/db/connect.js";
import { Rubric } from "../src/models/Rubric.js";
import { Submission } from "../src/models/Submission.js";
import { Review } from "../src/models/Review.js";
import { MOCK_RUBRIC, SUBMISSIONS } from "./syntheticData.js";

const uri = process.env.MONGO_URI;
if (!uri) {
  console.error("Set MONGO_URI in .env (e.g. mongodb://127.0.0.1:27017/w2_project_reviewer)");
  process.exit(1);
}

try {
  await connectDatabase(uri);
  const deleted = await Promise.all([Review.deleteMany({}), Submission.deleteMany({}), Rubric.deleteMany({})]);
  console.log(`Cleared database "${mongoose.connection.name}": reviews=${deleted[0].deletedCount} submissions=${deleted[1].deletedCount} rubrics=${deleted[2].deletedCount}`);

  const rubric = await Rubric.create(MOCK_RUBRIC);
  console.log(`Rubric ${rubric._id}: ${rubric.title} (${rubric.criteria.map((c) => c.name).join(", ")})`);
  for (const data of SUBMISSIONS) {
    const s = await Submission.create({ ...data, rubricId: rubric._id });
    console.log(`Submission ${s._id}: ${s.projectName} [${s.status}] code=${s.codeExcerpt ? `${s.codeExcerpt.length} chars` : "none"}`);
  }
} catch (err) {
  console.error("Seed failed:", err.message);
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
