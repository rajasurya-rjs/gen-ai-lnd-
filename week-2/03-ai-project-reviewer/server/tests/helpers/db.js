import { after, before, beforeEach } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { connectDatabase, disconnectDatabase } from "../../src/db/connect.js";
import { Rubric } from "../../src/models/Rubric.js";
import { Submission } from "../../src/models/Submission.js";
import { Review } from "../../src/models/Review.js";

/**
 * Registers hooks that run an in-memory MongoDB for the current test file:
 * no local MongoDB, network or API key is needed. Collections are emptied
 * before every test. Set MONGOMS_SYSTEM_BINARY=/path/to/mongod to reuse an
 * installed mongod instead of the downloaded binary.
 */
export function useInMemoryMongo() {
  let mongod;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDatabase(mongod.getUri("w2_project_reviewer_test"));
  });
  beforeEach(async () => {
    if (mongoose.connection.readyState !== 1) await connectDatabase(mongod.getUri("w2_project_reviewer_test"));
    await Promise.all([Review.deleteMany({}), Submission.deleteMany({}), Rubric.deleteMany({})]);
  });
  after(async () => {
    await disconnectDatabase();
    await mongod?.stop();
  });
  return { reconnect: () => connectDatabase(mongod.getUri("w2_project_reviewer_test")) };
}
