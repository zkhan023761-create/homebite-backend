import mongoose from "mongoose";

const cookProfileSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    kitchenName: { type: String, required: true, trim: true, maxlength: 140 },
    cuisine: { type: [String], default: [] },
    areaServed: { type: [String], default: [], index: true },
    city: { type: String, trim: true, default: "", index: true },
    vegType: { type: String, enum: ["veg", "nonveg", "jain", "both"], default: "veg", index: true },
    photos: { type: [String], default: [] },
    deliveryOrPickup: { type: String, enum: ["delivery", "pickup", "both"], default: "both" },
    deliveryRadius: { type: Number, min: 0, default: 3 },
    timeSlots: { type: [String], default: [] },
    languages: { type: [String], default: [] },
    avgRating: { type: Number, default: 0, min: 0, max: 5 },
    reviewCount: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected", "paused"],
      default: "pending",
      index: true,
    },
    rejectedReason: { type: String, default: "" },
    adminNotes: { type: String, default: "" },
    verification: {
      identityChecked: { type: Boolean, default: false },
      registrationChecked: { type: Boolean, default: false },
      simulated: { type: Boolean, default: true },
    },
    sample: { type: Boolean, default: false },
  },
  { timestamps: true },
);

cookProfileSchema.index({ status: 1, areaServed: 1, vegType: 1 });

const CookProfile = mongoose.models.CookProfile || mongoose.model("CookProfile", cookProfileSchema);

export { CookProfile };
