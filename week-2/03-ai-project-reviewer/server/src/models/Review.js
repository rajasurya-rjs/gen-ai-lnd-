import mongoose from "mongoose";
import { LIMITS, REVIEW_STATUSES } from "./limits.js";

const reviewSchema = new mongoose.Schema(
  {
    submissionId: { type: mongoose.Schema.Types.ObjectId, ref: "Submission", required: true, index: true },
    // Written once, by the model, when the draft is generated. Never edited afterwards.
    draftFeedback: { type: String, required: true, maxlength: LIMITS.draftFeedback },
    // Written once, by the instructor, at approval. Absent (null) while the review is a draft.
    finalFeedback: { type: String, default: null, maxlength: LIMITS.finalFeedback },
    status: { type: String, enum: REVIEW_STATUSES, default: "draft" },
    approvedAt: { type: Date, default: null },
    // Provenance of the draft (which model, how many attempts the post-check needed).
    model: { type: String, default: null },
    generationAttempts: { type: Number, default: 1 },
  },
  { timestamps: true }
);

// At most ONE approved review per submission, enforced by MongoDB itself.
// Extra drafts (bonus: comparison drafts) are unlimited; a second approval of
// a different draft for the same submission fails with a duplicate-key error,
// which the service maps to HTTP 409.
reviewSchema.index(
  { submissionId: 1 },
  { unique: true, partialFilterExpression: { status: "approved" }, name: "one_approved_review_per_submission" }
);

export const Review = mongoose.models.Review ?? mongoose.model("Review", reviewSchema);
