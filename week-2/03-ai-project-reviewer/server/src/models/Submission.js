import mongoose from "mongoose";
import { LIMITS, SUBMISSION_STATUSES } from "./limits.js";

const submissionSchema = new mongoose.Schema(
  {
    rubricId: { type: mongoose.Schema.Types.ObjectId, ref: "Rubric", required: true, index: true },
    projectName: { type: String, required: true, trim: true, maxlength: LIMITS.projectName },
    summary: { type: String, required: true, trim: true, maxlength: LIMITS.summary },
    // Optional: a summary-only submission stores an empty string, and the prompt
    // then says explicitly that no code was supplied.
    codeExcerpt: { type: String, default: "", maxlength: LIMITS.codeExcerpt },
    // pending -> reviewed, set by JavaScript only when an instructor approves a review.
    status: { type: String, enum: SUBMISSION_STATUSES, default: "pending" },
  },
  { timestamps: true }
);

export const Submission = mongoose.models.Submission ?? mongoose.model("Submission", submissionSchema);
