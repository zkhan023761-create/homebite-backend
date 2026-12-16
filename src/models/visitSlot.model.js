import mongoose from "mongoose";

const visitSlotSchema = new mongoose.Schema(
  {
    listing: { type: mongoose.Schema.Types.ObjectId, ref: "PGListing", required: true, index: true },
    enquiry: { type: mongoose.Schema.Types.ObjectId, ref: "Enquiry", required: true, index: true },
    tenant: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    slot: { type: Date, required: true },
    status: { type: String, enum: ["proposed", "confirmed", "cancelled"], default: "proposed", index: true },
  },
  { timestamps: true },
);

const VisitSlot = mongoose.models.VisitSlot || mongoose.model("VisitSlot", visitSlotSchema);

export { VisitSlot };
