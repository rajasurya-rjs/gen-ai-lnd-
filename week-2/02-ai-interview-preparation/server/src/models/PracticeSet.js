import mongoose from "mongoose";
import { parseNumberedQuestions } from "../core/questionText.js";

/**
 * A generated question set. `questionsText` is the plain-text output of the
 * interviewer prompt after the count check; `questions` is a read-only virtual
 * that splits it into lines for the React practice page.
 */
const practiceSetSchema = new mongoose.Schema(
  {
    profileId: { type: mongoose.Schema.Types.ObjectId, ref: "InterviewProfile", required: true, index: true },
    questionsText: { type: String, required: true, trim: true, minlength: 1, maxlength: 20000 },
    questionCount: { type: Number, required: true, min: 1, max: 10 },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    toJSON: { virtuals: true, versionKey: false, transform: (_doc, ret) => (delete ret.id, ret) },
  }
);

practiceSetSchema.virtual("questions").get(function questions() {
  return parseNumberedQuestions(this.questionsText).questions;
});

practiceSetSchema.index({ profileId: 1, createdAt: -1, _id: -1 });

export const PracticeSet = mongoose.models.PracticeSet ?? mongoose.model("PracticeSet", practiceSetSchema);
