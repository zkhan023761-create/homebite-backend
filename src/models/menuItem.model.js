import mongoose from "mongoose";

const menuItemSchema = new mongoose.Schema(
  {
    cook: { type: mongoose.Schema.Types.ObjectId, ref: "CookProfile", required: true, index: true },
    items: { type: [String], required: true },
    mealType: { type: String, enum: ["breakfast", "lunch", "dinner"], required: true, index: true },
    price: { type: Number, required: true, min: 0, index: true },
    photo: { type: String, default: "" },
    date: { type: Date, default: Date.now, index: true },
    available: { type: Boolean, default: true, index: true },
    cutOffHoursBefore: { type: Number, default: 12, min: 0, max: 72 },
    maxSkipsPerMonth: { type: Number, default: 4, min: 0, max: 31 },
    createdBy: { type: String, enum: ["manual", "voice"], default: "manual" },
    sample: { type: Boolean, default: false },
  },
  { timestamps: true },
);

menuItemSchema.index({ cook: 1, mealType: 1, available: 1 });

const MenuItem = mongoose.models.MenuItem || mongoose.model("MenuItem", menuItemSchema);

export { MenuItem };
