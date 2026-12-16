import mongoose from "mongoose";

const pgListingSchema = new mongoose.Schema(
  {
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    category: { type: String, enum: ["budget", "standard", "premium"], required: true, index: true },
    rent: { type: Number, required: true, min: 0, index: true },
    deposit: { type: Number, default: 0, min: 0 },
    area: { type: String, required: true, trim: true, index: true },
    city: { type: String, required: true, trim: true, index: true },
    address: { type: String, trim: true, default: "", maxlength: 300 },
    pincode: { type: String, trim: true, default: "", maxlength: 10 },
    totalRooms: { type: Number, min: 0, default: 1 },
    availableRooms: { type: Number, min: 0, default: 1 },
    totalBeds: { type: Number, min: 0, default: 1 },
    availableBeds: { type: Number, min: 0, default: 1 },
    description: { type: String, trim: true, default: "", maxlength: 2000 },
    location: {
      lat: { type: Number, default: 0 },
      lng: { type: Number, default: 0 },
    },
    distanceToCollege: { type: Number, min: 0, default: 0 },
    roomType: { type: String, enum: ["single", "shared", "pg", "flat"], required: true, index: true },
    facilities: {
      ac: { type: Boolean, default: false },
      attachedBathroom: { type: Boolean, default: false },
      wifi: { type: Boolean, default: false },
      furnished: { type: Boolean, default: false },
      laundry: { type: Boolean, default: false },
      food: { type: Boolean, default: false },
      security: { type: Boolean, default: false },
    },
    genderSpecific: { type: String, enum: ["any", "male", "female"], default: "any" },
    preferredTenant: { type: String, enum: ["any", "students", "professionals"], default: "any" },
    availableFrom: { type: Date, default: null },
    rules: { type: [String], default: [] },
    photos: { type: [String], default: [] },
    documents: {
      idProof: { type: String, default: "" },
      ownershipProof: { type: String, default: "" },
      utilityBill: { type: String, default: "" },
      propertyTaxOrNoc: { type: String, default: "" },
    },
    documentDetails: {
      type: [
        {
          docType: { type: String, trim: true, default: "" },
          title: { type: String, trim: true, default: "" },
          referenceNumber: { type: String, trim: true, default: "" },
          issuedBy: { type: String, trim: true, default: "" },
          fileUrl: { type: String, trim: true, default: "" },
          notes: { type: String, trim: true, default: "" },
        },
      ],
      default: [],
    },
    availability: { type: Boolean, default: true, index: true },
    listingFeePaid: { type: Boolean, default: false },
    listingFeeAmount: { type: Number, default: 500, min: 0 },
    status: {
      type: String,
      enum: ["draft", "pending", "approved", "rejected", "paused", "rented"],
      default: "pending",
      index: true,
    },
    verificationStatus: {
      type: String,
      enum: ["draft", "submitted", "under_review", "approved", "rejected", "resubmission_required"],
      default: "submitted",
      index: true,
    },
    rejectedReason: { type: String, default: "" },
    adminNotes: { type: String, default: "" },
    approvalHistory: {
      type: [
        {
          status: { type: String, trim: true, default: "" },
          reason: { type: String, trim: true, default: "" },
          notes: { type: String, trim: true, default: "" },
          adminId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
          timestamp: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    verification: {
      photosSubmitted: { type: Boolean, default: false },
      listingReviewed: { type: Boolean, default: false },
      ownerIdentityChecked: { type: Boolean, default: false },
      authorisationChecked: { type: Boolean, default: false },
      simulated: { type: Boolean, default: true },
    },
    sample: { type: Boolean, default: false },
  },
  { timestamps: true },
);

pgListingSchema.index({ status: 1, city: 1, area: 1, rent: 1 });
pgListingSchema.index({ status: 1, category: 1, roomType: 1 });

const PGListing = mongoose.models.PGListing || mongoose.model("PGListing", pgListingSchema);

export { PGListing };
