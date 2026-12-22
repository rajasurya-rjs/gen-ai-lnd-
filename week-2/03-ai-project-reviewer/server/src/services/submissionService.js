import { NotFoundError } from "../core/errors.js";
import { Rubric } from "../models/Rubric.js";
import { Submission } from "../models/Submission.js";
import { Review } from "../models/Review.js";

export function createSubmissionService({ logger }) {
  return {
    /** The referenced rubric must exist (404) before anything is written. */
    async create(data) {
      const rubric = await Rubric.findById(data.rubricId, { title: 1 }).lean();
      if (!rubric) throw new NotFoundError(`Rubric ${data.rubricId} not found`);
      // status is never taken from the client: every new submission starts pending.
      const submission = await Submission.create({ ...data, status: "pending" });
      logger.info(
        `[db] submission created id=${submission._id} rubric=${rubric._id} status=pending codeExcerpt=${submission.codeExcerpt ? `${submission.codeExcerpt.length} chars` : "none"}`
      );
      return { ...submission.toObject(), rubric: { _id: rubric._id, title: rubric.title } };
    },

    /** Every submission with its rubric title and a summary of its reviews. */
    async list() {
      const [submissions, counts] = await Promise.all([
        Submission.find().sort({ createdAt: -1 }).populate("rubricId", "title").lean(),
        Review.aggregate([
          { $sort: { createdAt: 1 } },
          {
            $group: {
              _id: "$submissionId",
              drafts: { $sum: { $cond: [{ $eq: ["$status", "draft"] }, 1, 0] } },
              approved: { $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] } },
              latestStatus: { $last: "$status" },
              latestAt: { $last: "$createdAt" },
            },
          },
        ]),
      ]);
      const bySubmission = new Map(counts.map((c) => [String(c._id), c]));
      return submissions.map(({ rubricId, ...s }) => {
        const c = bySubmission.get(String(s._id));
        return {
          ...s,
          rubricId: rubricId?._id ?? rubricId ?? null,
          rubric: rubricId ? { _id: rubricId._id, title: rubricId.title } : null,
          reviewCounts: { draft: c?.drafts ?? 0, approved: c?.approved ?? 0 },
          latestReviewStatus: c?.latestStatus ?? null,
        };
      });
    },

    /** Submission + its full rubric, or 404. */
    async getWithRubric(id) {
      const submission = await Submission.findById(id).lean();
      if (!submission) throw new NotFoundError(`Submission ${id} not found`);
      const rubric = await Rubric.findById(submission.rubricId).lean();
      return { submission, rubric };
    },
  };
}
