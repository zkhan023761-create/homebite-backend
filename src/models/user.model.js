import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
    phone: { type: String, trim: true, default: "", maxlength: 20 },
    passwordHash: { type: String, default: "" },
    authProvider: { type: String, enum: ["local", "google"], default: "local" },
    googleId: { type: String, default: "" },
    role: { type: String, enum: ["tenant", "owner", "cook", "admin"], default: "tenant", index: true },
    city: { type: String, trim: true, default: "", index: true },
    budget: { type: Number, min: 0, default: null },
    foodPreference: { type: String, enum: ["veg", "nonveg", "jain"], default: "veg" },
    workOrStudyPlace: { type: String, trim: true, default: "", maxlength: 200 },
    failedLogins: { type: Number, default: 0 },
    lockedUntil: { type: Date, default: null },
    resetOtpHash: { type: String, default: "" },
    resetOtpExpiresAt: { type: Date, default: null },
    resetOtpAttempts: { type: Number, default: 0 },
    subscriptionTier: { type: String, enum: ["free", "premium"], default: "free" },
    subscriptionExpiresAt: { type: Date, default: null },
    paymentDetails: {
      upiId: { type: String, trim: true, default: "", maxlength: 100 },
      registeredMobile: { type: String, trim: true, default: "", maxlength: 20 },
      status: {
        type: String,
        enum: [
          "details_missing",
          "details_submitted",
          "under_verification",
          "verified",
          "rejected",
          "update_required",
        ],
        default: "details_missing",
        index: true,
      },
      rejectionReason: { type: String, trim: true, default: "", maxlength: 500 },
      adminNotes: { type: String, trim: true, default: "", maxlength: 500 },
      submittedAt: { type: Date, default: null },
      verifiedAt: { type: Date, default: null },
      verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    },
    blocked: { type: Boolean, default: false },
    sample: { type: Boolean, default: false },
  },
  { timestamps: true },
);

const User = mongoose.models.User || mongoose.model("User", userSchema);

export { User };
