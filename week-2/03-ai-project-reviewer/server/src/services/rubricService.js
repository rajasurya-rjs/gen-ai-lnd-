import { Rubric } from "../models/Rubric.js";

export function createRubricService({ logger }) {
  return {
    async create(data) {
      const rubric = await Rubric.create(data);
      logger.info(`[db] rubric created id=${rubric._id} criteria=${rubric.criteria.length} title="${rubric.title}"`);
      return rubric.toObject();
    },

    async list() {
      return Rubric.find().sort({ createdAt: -1 }).lean();
    },
  };
}
