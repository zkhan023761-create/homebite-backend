import mongoose from "mongoose";

const reportSchema = new mongoose.Schema(
  {
    reporter: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    targetType: { type: String, enum: ["listing", "cook", "user", "help"], required: true },
    targetId: { type: mongoose.Schema.Types.ObjectId, default: null },
    reason: { type: String, required: true, trim: true, maxlength: 1000 },
    status: { type: String, enum: ["open", "actioned", "dismissed"], default: "open", index: true },
    resolutionNote: { type: String, trim: true, default: "", maxlength: 500 },
  },
  { timestamps: true },
);

reportSchema.index({ targetType: 1, targetId: 1 });

const Report = mongoose.models.Report || mongoose.model("Report", reportSchema);

export { Report };
