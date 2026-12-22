import mongoose from "mongoose";

export const EXPERIENCE_LEVELS = Object.freeze(["Beginner", "Intermediate", "Advanced"]);
export const MAX_TOPICS = 10;

/**
 * A saved interview preparation profile. Every AI call loads this document
 * from MongoDB by id, so the model always sees the stored role, level and
 * topics rather than whatever the browser sends.
 */
const interviewProfileSchema = new mongoose.Schema(
  {
    role: { type: String, required: [true, "role is required"], trim: true, minlength: 1, maxlength: 80 },
    experienceLevel: {
      type: String,
      required: [true, "experienceLevel is required"],
      enum: { values: EXPERIENCE_LEVELS, message: "experienceLevel must be Beginner, Intermediate or Advanced" },
    },
    topics: {
      type: [{ type: String, trim: true, maxlength: 40 }],
      validate: {
        validator: (topics) =>
          Array.isArray(topics) && topics.length > 0 && topics.length <= MAX_TOPICS && topics.every((t) => typeof t === "string" && t.trim().length > 0),
        message: `topics must be a non-empty array (max ${MAX_TOPICS}) of non-blank strings`,
      },
    },
  },
  { timestamps: true, toJSON: { versionKey: false } }
);

interviewProfileSchema.index({ createdAt: -1 });

export const InterviewProfile = mongoose.models.InterviewProfile ?? mongoose.model("InterviewProfile", interviewProfileSchema);
