import mongoose from "mongoose";

const payoutRequestSchema = new mongoose.Schema(
  {
    provider: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    providerRole: { type: String, enum: ["cook", "owner"], required: true, index: true },
    amount: { type: Number, required: true, min: 1 },
    upiId: { type: String, required: true, trim: true, maxlength: 100 },
    registeredMobile: { type: String, required: true, trim: true, maxlength: 20 },
    transactionIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Transaction" }],
    status: {
      type: String,
      enum: ["pending_approval", "approved", "processing", "paid", "failed", "rejected"],
      default: "pending_approval",
      index: true,
    },
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    approvedAt: { type: Date, default: null },
    rejectedReason: { type: String, trim: true, default: "", maxlength: 500 },
    adminNotes: { type: String, trim: true, default: "", maxlength: 500 },
    payoutReference: { type: String, trim: true, default: "", maxlength: 120 },
    paidAt: { type: Date, default: null },
    failureReason: { type: String, trim: true, default: "", maxlength: 500 },
    retryCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

payoutRequestSchema.index({ provider: 1, createdAt: -1 });
payoutRequestSchema.index({ status: 1, createdAt: -1 });

const PayoutRequest =
  mongoose.models.PayoutRequest || mongoose.model("PayoutRequest", payoutRequestSchema);

export { PayoutRequest };
