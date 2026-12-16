import mongoose from "mongoose";

const enquirySchema = new mongoose.Schema(
  {
    tenant: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    listing: { type: mongoose.Schema.Types.ObjectId, ref: "PGListing", required: true, index: true },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    message: { type: String, required: true, trim: true, maxlength: 1000 },
    status: { type: String, enum: ["pending", "accepted", "rejected"], default: "pending", index: true },
    sample: { type: Boolean, default: false },
  },
  { timestamps: true },
);

enquirySchema.index({ tenant: 1, listing: 1 });

const Enquiry = mongoose.models.Enquiry || mongoose.model("Enquiry", enquirySchema);

export { Enquiry };
