import { ConflictError, NotFoundError } from "../core/errors.js";
import { Review } from "../models/Review.js";
import { Submission } from "../models/Submission.js";

/**
 * Review lifecycle. JavaScript + MongoDB own every state transition:
 *   (none) --generate--> draft --approve (instructor)--> approved
 * The model is only consulted to produce draftFeedback text; it can never
 * approve, release or change a status.
 */
export function createReviewService({ generator, submissionService, logger }) {
  return {
    /** Generate and persist a new draft. Saved only after the model produced a valid draft. */
    async generateDraft(submissionId) {
      const { submission, rubric } = await submissionService.getWithRubric(submissionId);
      if (!rubric) throw new NotFoundError(`Rubric ${submission.rubricId} for submission ${submissionId} not found`);

      // Throws UpstreamError (502) on failure -> nothing below runs, no review is written.
      const { draftFeedback, attempts } = await generator.generate({ rubric, submission });

      const review = await Review.create({
        submissionId: submission._id,
        draftFeedback,
        status: "draft", // never approved automatically
        finalFeedback: null,
        model: generator.modelName,
        generationAttempts: attempts,
      });
      logger.info(
        `[db] review draft created id=${review._id} submission=${submission._id} status=draft chars=${draftFeedback.length} attempts=${attempts}`
      );
      return review.toObject();
    },

    /** All reviews (drafts and approved) for one submission, oldest first. */
    async listForSubmission(submissionId) {
      const { submission, rubric } = await submissionService.getWithRubric(submissionId);
      const reviews = await Review.find({ submissionId: submission._id }).sort({ createdAt: 1, _id: 1 }).lean();
      return {
        submission: { ...submission, rubric: rubric ? { _id: rubric._id, title: rubric.title, criteria: rubric.criteria } : null },
        reviews,
      };
    },

    /**
     * Explicit instructor approval. All rules are checked BEFORE any write, and
     * the write itself is conditional ({ _id, status: "draft" }) so two
     * concurrent approvals cannot both succeed.
     */
    async approve(reviewId, finalFeedback) {
      const review = await Review.findById(reviewId).lean();
      if (!review) throw new NotFoundError(`Review ${reviewId} not found`);
      if (review.status === "approved") {
        throw new ConflictError("Review is already approved; released feedback cannot be approved again or changed");
      }
      if (!(await Submission.exists({ _id: review.submissionId }))) {
        throw new NotFoundError(`Submission ${review.submissionId} for review ${reviewId} not found`);
      }
      if (await Review.exists({ submissionId: review.submissionId, status: "approved" })) {
        throw new ConflictError("This submission already has approved feedback; other drafts are kept for comparison only");
      }

      let approved;
      try {
        approved = await Review.findOneAndUpdate(
          { _id: reviewId, status: "draft" },
          { $set: { status: "approved", finalFeedback, approvedAt: new Date() } }, // draftFeedback is never touched
          { returnDocument: "after", runValidators: true }
        ).lean();
      } catch (err) {
        // Partial unique index: another draft of this submission was approved concurrently.
        if (err?.code === 11000) throw new ConflictError("This submission already has approved feedback");
        throw err;
      }
      if (!approved) throw new ConflictError("Review is already approved; released feedback cannot be approved again or changed");

      const submission = await Submission.findOneAndUpdate(
        { _id: review.submissionId },
        { $set: { status: "reviewed" } },
        { returnDocument: "after", projection: { status: 1 } }
      ).lean();
      logger.info(
        `[db] review approved id=${approved._id} submission=${review.submissionId} finalChars=${finalFeedback.length} draftUnchanged=${approved.draftFeedback === review.draftFeedback} submissionStatus=${submission?.status}`
      );
      return { review: approved, submission: { _id: review.submissionId, status: submission?.status ?? "reviewed" } };
    },
  };
}
