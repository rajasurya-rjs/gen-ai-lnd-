import { dbCall } from "../core/db.js";
import { parseIdParam, parseOrThrow } from "../core/validation.js";
import { InterviewProfile } from "../models/InterviewProfile.js";
import { PracticeSet } from "../models/PracticeSet.js";
import { AnswerReview } from "../models/AnswerReview.js";
import { createProfileSchema } from "../schemas/requestSchemas.js";
import { getProfileOrThrow } from "../services/profile.service.js";

/**
 * Profile controller (no AI). Express 5 forwards rejected promises to the
 * error middleware, so each handler only describes the happy path.
 */
export function createProfilesController({ logger }) {
  /** Shared handler factory for "list this profile's X, newest first". */
  const listForProfile = (Model, label) => async (req, res) => {
    const profileId = parseIdParam(req.params.id);
    await getProfileOrThrow(profileId);
    const items = await dbCall(`list ${label}`, () => Model.find({ profileId }).sort({ createdAt: -1, _id: -1 }));
    res.set("Cache-Control", "no-store");
    res.status(200).json(items);
  };

  return {
    async create(req, res) {
      const input = parseOrThrow(createProfileSchema, req.body);
      const profile = await dbCall("create InterviewProfile", () => InterviewProfile.create(input));
      logger.info(`[db] saved InterviewProfile ${profile._id} role="${profile.role}" level=${profile.experienceLevel} topics=${profile.topics.length}`);
      res.status(201).json(profile);
    },

    async list(_req, res) {
      const profiles = await dbCall("list InterviewProfile", () => InterviewProfile.find().sort({ createdAt: -1, _id: -1 }));
      res.set("Cache-Control", "no-store");
      res.status(200).json(profiles);
    },

    listReviews: listForProfile(AnswerReview, "AnswerReview"),
    listPracticeSets: listForProfile(PracticeSet, "PracticeSet"),
  };
}
