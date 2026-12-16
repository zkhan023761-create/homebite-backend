import mongoose from "mongoose";

const skipSchema = new mongoose.Schema(
  {
    requestId: { type: mongoose.Schema.Types.ObjectId, ref: "MealRequest", required: true, index: true },
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    cookId: { type: mongoose.Schema.Types.ObjectId, ref: "CookProfile", required: true, index: true },
    mealId: { type: mongoose.Schema.Types.ObjectId, ref: "MenuItem", default: null },
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/, index: true },
    mealType: { type: String, enum: ["breakfast", "lunch", "dinner"], required: true },
    creditAmount: { type: Number, required: true, min: 0 },
    status: { type: String, enum: ["active", "cancelled"], default: "active", index: true },
  },
  { timestamps: true },
);

skipSchema.index(
  { requestId: 1, date: 1, mealType: 1 },
  { unique: true, partialFilterExpression: { status: "active" } },
);
skipSchema.index({ cookId: 1, date: 1, status: 1 });
skipSchema.index({ tenantId: 1, status: 1, date: 1 });

const Skip = mongoose.models.Skip || mongoose.model("Skip", skipSchema);

export { Skip };
