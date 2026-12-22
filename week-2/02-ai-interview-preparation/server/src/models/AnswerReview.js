import mongoose from "mongoose";

export const RUBRICS = Object.freeze(["conceptual", "coding"]);

/**
 * One evaluated answer. `feedback` is the evaluator's plain-text output;
 * `score` and `verdict` are parsed from it by code (not trusted blindly) so the
 * history page can show them without re-reading the text.
 */
const answerReviewSchema = new mongoose.Schema(
  {
    profileId: { type: mongoose.Schema.Types.ObjectId, ref: "InterviewProfile", required: true, index: true },
    question: { type: String, required: true, trim: true, minlength: 1, maxlength: 1000 },
    answer: { type: String, required: true, trim: true, minlength: 1, maxlength: 6000 },
    rubric: { type: String, enum: RUBRICS, default: "conceptual" },
    feedback: { type: String, required: true, trim: true, minlength: 1, maxlength: 20000 },
    score: { type: Number, min: 0, max: 10 },
    verdict: { type: String, trim: true, maxlength: 40 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, toJSON: { versionKey: false } }
);

answerReviewSchema.index({ profileId: 1, createdAt: -1, _id: -1 });

export const AnswerReview = mongoose.models.AnswerReview ?? mongoose.model("AnswerReview", answerReviewSchema);
