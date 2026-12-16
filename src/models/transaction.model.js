import mongoose from "mongoose";

const transactionSchema = new mongoose.Schema(
  {
    receiptNumber: { type: String, required: true, unique: true, index: true },
    targetType: {
      type: String,
      enum: ["pg_booking", "meal_order", "subscription", "listing_fee"],
      required: true,
      index: true,
    },
    targetId: { type: mongoose.Schema.Types.ObjectId, default: null },
    description: { type: String, required: true, trim: true, maxlength: 240 },
    payer: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    payee: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    payeeRole: { type: String, enum: ["owner", "cook", "admin"], default: "admin" },
    amount: { type: Number, required: true, min: 1 },
    baseAmount: { type: Number, default: 0, min: 0 },
    platformFee: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: "INR" },
    razorpayOrderId: { type: String, required: true, index: true },
    razorpayPaymentId: { type: String, default: "" },
    razorpaySignature: { type: String, default: "" },
    status: { type: String, enum: ["created", "paid", "failed", "refunded"], default: "created", index: true },
    payoutStatus: {
      type: String,
      enum: ["held_by_admin", "payout_requested", "released_to_payee", "not_applicable"],
      default: "held_by_admin",
      index: true,
    },
    payoutRequestId: { type: mongoose.Schema.Types.ObjectId, ref: "PayoutRequest", default: null },
    payoutReference: { type: String, default: "" },
    paidAt: { type: Date, default: null },
    payoutReleasedAt: { type: Date, default: null },
    refundId: { type: String, default: "" },
    refundAmount: { type: Number, default: 0, min: 0 },
    refundStatus: {
      type: String,
      enum: ["none", "initiated", "completed", "failed"],
      default: "none",
    },
    refundReason: { type: String, default: "", maxlength: 300 },
    refundedAt: { type: Date, default: null },
    webhookEventsProcessed: { type: [String], default: [] },
    failureReason: { type: String, default: "", maxlength: 300 },
    simulated: { type: Boolean, default: false },
  },
  { timestamps: true },
);

transactionSchema.index({ payer: 1, createdAt: -1 });
transactionSchema.index({ payee: 1, createdAt: -1 });
transactionSchema.index({ status: 1, payoutStatus: 1 });

const Transaction = mongoose.models.Transaction || mongoose.model("Transaction", transactionSchema);

export { Transaction };
