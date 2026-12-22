import mongoose from "mongoose";

/** Same limit the course starter used for generatedPlan; confirm validates it before saving. */
export const GENERATED_PLAN_MAX_CHARS = 50000;

const taskSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 500 },
  completed: { type: Boolean, default: false },
});

const schema = new mongoose.Schema(
  {
    goalId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "StudyGoal",
      required: true,
    },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    generatedPlan: { type: String, default: "", maxlength: GENERATED_PLAN_MAX_CHARS },
    source: { type: String, enum: ["manual", "ai"], default: "manual" },
    tasks: [taskSchema],
    // Added for the AI preview/confirm flow (only set on source "ai" plans):
    // the goal's updatedAt that the approved preview was generated from ...
    goalVersion: { type: Date },
    // ... and the server-issued preview identifier (bonus: duplicate-confirm protection).
    previewId: { type: String },
  },
  { timestamps: true },
);

// One saved plan per preview. Partial so manual plans (no previewId) are unaffected.
schema.index(
  { previewId: 1 },
  { unique: true, partialFilterExpression: { previewId: { $type: "string" } } },
);

export default mongoose.model("StudyPlan", schema);
