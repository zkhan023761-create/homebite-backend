import mongoose from "mongoose";

const mealPlanSchema = new mongoose.Schema(
  {
    cook: { type: mongoose.Schema.Types.ObjectId, ref: "CookProfile", required: true, index: true },
    type: { type: String, enum: ["single", "weekly", "monthly"], required: true, index: true },
    mealsPerDay: { type: Number, required: true, min: 1, max: 4 },
    price: { type: Number, required: true, min: 0 },
    sample: { type: Boolean, default: false },
  },
  { timestamps: true },
);

const MealPlan = mongoose.models.MealPlan || mongoose.model("MealPlan", mealPlanSchema);

export { MealPlan };
