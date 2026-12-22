import mongoose from "mongoose";
const schema = new mongoose.Schema(
  {
    subject: { type: String, required: true, trim: true, maxlength: 120 },
    topics: {
      type: [String],
      validate: (v) => v.length > 0 && v.every((t) => t.trim().length > 0),
    },
    deadline: { type: Date, required: true },
    hoursPerDay: { type: Number, required: true, min: 0.5, max: 24 },
    proficiency: {
      type: String,
      enum: ["Beginner", "Intermediate", "Advanced"],
      default: "Beginner",
    },
    status: { type: String, enum: ["active", "completed"], default: "active" },
  },
  { timestamps: true },
);
export default mongoose.model("StudyGoal", schema);
