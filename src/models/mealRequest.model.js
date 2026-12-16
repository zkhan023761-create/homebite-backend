import mongoose from "mongoose";

const mealRequestSchema = new mongoose.Schema(
  {
    tenant: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    cook: { type: mongoose.Schema.Types.ObjectId, ref: "CookProfile", required: true, index: true },
    menuItem: { type: mongoose.Schema.Types.ObjectId, ref: "MenuItem", default: null },
    mealPlan: { type: mongoose.Schema.Types.ObjectId, ref: "MealPlan", default: null },
    status: {
      type: String,
      enum: ["pending", "accepted", "preparing", "completed", "rejected"],
      default: "pending",
      index: true,
    },
    notes: { type: String, trim: true, default: "", maxlength: 500 },
    sample: { type: Boolean, default: false },
  },
  { timestamps: true },
);

mealRequestSchema.index({ cook: 1, status: 1 });
mealRequestSchema.index({ tenant: 1, cook: 1, status: 1 });

const MealRequest = mongoose.models.MealRequest || mongoose.model("MealRequest", mealRequestSchema);

export { MealRequest };
