import mongoose from "mongoose";

const emailLogSchema = new mongoose.Schema(
  {
    to: { type: String, required: true, trim: true, lowercase: true, index: true },
    subject: { type: String, required: true, trim: true, maxlength: 300 },
    template: { type: String, required: true, trim: true, index: true },
    eventKey: { type: String, trim: true, default: undefined },
    status: { type: String, enum: ["sent", "failed", "skipped"], required: true, index: true },
    providerId: { type: String, default: "" },
    error: { type: String, default: "", maxlength: 500 },
    attempts: { type: Number, default: 1, min: 1 },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true },
);

emailLogSchema.index({ eventKey: 1 }, { unique: true, sparse: true });
emailLogSchema.index({ createdAt: -1 });

const EmailLog = mongoose.models.EmailLog || mongoose.model("EmailLog", emailLogSchema);

export { EmailLog };
