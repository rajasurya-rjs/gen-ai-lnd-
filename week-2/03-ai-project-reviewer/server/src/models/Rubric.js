import mongoose from "mongoose";
import { LIMITS } from "./limits.js";

const criterionSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: LIMITS.criterionName },
    description: { type: String, required: true, trim: true, maxlength: LIMITS.criterionDescription },
  },
  { _id: false }
);

const rubricSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: LIMITS.rubricTitle },
    criteria: {
      type: [criterionSchema],
      validate: {
        validator: (list) => Array.isArray(list) && list.length >= 1 && list.length <= LIMITS.criteriaMax,
        message: `criteria must contain between 1 and ${LIMITS.criteriaMax} items`,
      },
    },
    assignmentInstructions: { type: String, required: true, trim: true, maxlength: LIMITS.assignmentInstructions },
  },
  { timestamps: true }
);

export const Rubric = mongoose.models.Rubric ?? mongoose.model("Rubric", rubricSchema);
