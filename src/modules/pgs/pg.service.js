import { BadRequestError, NotFoundError } from "@rheajs/core";
import { CookProfile, Enquiry, PGListing, Review, User } from "../../models/index.js";
import { emailService } from "../../services/email.service.js";
import { paginatedResult, parsePagination } from "../../utils/pagination.js";
import { redactUserContact } from "../../utils/privacy.js";

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sanitizeListing(doc, allowContact = false, allowPrivate = false) {
  const obj = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  obj.id = obj._id.toString();
  if (obj.owner && typeof obj.owner === "object") {
    obj.owner = redactUserContact(obj.owner, allowContact);
  }
  if (!allowPrivate) {
    delete obj.documents;
    delete obj.documentDetails;
    delete obj.adminNotes;
    delete obj.approvalHistory;
    delete obj.rejectedReason;
  }
  return obj;
}

const SORT_MAP = {
  rent_asc: { rent: 1 },
  rent_desc: { rent: -1 },
  distance_asc: { distanceToCollege: 1 },
  distance: { distanceToCollege: 1 },
  newest: { createdAt: -1 },
};

async function listPublicPGs(query) {
  const { page, limit, skip } = parsePagination(query);
  // Business rule: only approved listings appear in public search.
  const filter = { status: "approved" };

  if (query.city) filter.city = new RegExp(escapeRegex(query.city), "i");
  const searchText = (query.q || query.area || "").trim();
  if (searchText) {
    const rx = new RegExp(escapeRegex(searchText), "i");
    filter.$or = [
      { area: rx },
      { city: rx },
      { title: rx },
      { category: rx },
      { roomType: rx },
      { rules: { $elemMatch: { $regex: rx } } },
    ];
  }
  if (query.category) filter.category = query.category;
  if (query.roomType) filter.roomType = query.roomType;

  if (query.minRent !== undefined || query.maxRent !== undefined) {
    filter.rent = {};
    if (query.minRent !== undefined) filter.rent.$gte = query.minRent;
    if (query.maxRent !== undefined) filter.rent.$lte = query.maxRent;
  }

  if (query.maxDistance !== undefined) {
    filter.distanceToCollege = { $lte: query.maxDistance };
  }

  const facilityKeys = ["ac", "attachedBathroom", "wifi", "furnished", "laundry", "food", "security"];
  for (const key of facilityKeys) {
    if (query[key] === true) filter[`facilities.${key}`] = true;
  }
  if (query.vegFood === true) {
    filter["facilities.food"] = true;
  }
  if (query.genderSpecific && query.genderSpecific !== "any") {
    filter.genderSpecific = query.genderSpecific;
  }

  const sort = SORT_MAP[query.sort] ?? SORT_MAP.newest;

  const [rows, total] = await Promise.all([
    PGListing.find(filter).populate("owner", "name role city workOrStudyPlace").sort(sort).skip(skip).limit(limit).lean(),
    PGListing.countDocuments(filter),
  ]);

  return paginatedResult(
    rows.map((r) => sanitizeListing(r, false)),
    total,
    page,
    limit,
  );
}

async function getPGById(id, viewer) {
  const listing = await PGListing.findById(id).populate("owner", "name email phone role city workOrStudyPlace").lean();
  if (!listing) throw new NotFoundError("PG listing not found");

  const ownerId = listing.owner?._id?.toString();
  const isOwner = viewer && ownerId === viewer.id;
  const isAdmin = viewer && viewer.role === "admin";

  if (listing.status !== "approved" && !isOwner && !isAdmin) {
    throw new NotFoundError("PG listing not found");
  }

  let allowContact = Boolean(isOwner || isAdmin);
  let myEnquiry = null;
  if (viewer) {
    myEnquiry = await Enquiry.findOne({ listing: listing._id, tenant: viewer.id }).sort({ createdAt: -1 }).lean();
    if (!allowContact && myEnquiry?.status === "accepted") {
      allowContact = true;
    }
  }

  const [reviews, nearbyCooks] = await Promise.all([
    Review.find({
      targetType: "listing",
      targetId: listing._id,
      $or: [{ status: "approved" }, { status: { $exists: false } }],
    })
      .populate("author", "name")
      .sort({ createdAt: -1 })
      .limit(20)
      .lean(),
    CookProfile.find({ status: "approved", city: new RegExp(listing.city, "i") })
      .select("kitchenName cuisine areaServed vegType photos avgRating")
      .limit(3)
      .lean(),
  ]);

  return {
    ...sanitizeListing(listing, allowContact, Boolean(isOwner || isAdmin)),
    myEnquiry: myEnquiry ? { id: myEnquiry._id.toString(), status: myEnquiry.status } : null,
    reviews: reviews.map((r) => ({ ...r, id: r._id.toString() })),
    nearbyCooks: nearbyCooks.map((c) => ({ ...c, id: c._id.toString() })),
  };
}

async function listMyPGs(ownerId, query) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { owner: ownerId };
  if (query.status && query.status !== "all") filter.status = query.status;

  const [rows, total] = await Promise.all([
    PGListing.find(filter).sort({ updatedAt: -1 }).skip(skip).limit(limit).lean(),
    PGListing.countDocuments(filter),
  ]);

  const listingIds = rows.map((r) => r._id);
  const enquiryCounts = await Enquiry.aggregate([
    { $match: { listing: { $in: listingIds } } },
    { $group: { _id: "$listing", count: { $sum: 1 } } },
  ]);
  const countMap = new Map(enquiryCounts.map((e) => [e._id.toString(), e.count]));

  return paginatedResult(
    rows.map((r) => ({
      ...sanitizeListing(r, true, true),
      requestsCount: countMap.get(r._id.toString()) ?? 0,
    })),
    total,
    page,
    limit,
  );
}

async function createPG(ownerId, data) {
  const isDraft = data.verificationStatus === "draft";
  const verificationStatus = isDraft ? "draft" : "submitted";
  const status = isDraft ? "draft" : "pending";

  const listing = await PGListing.create({
    ...data,
    owner: ownerId,
    status,
    verificationStatus,
    approvalHistory: isDraft
      ? []
      : [{ status: "submitted", reason: "", notes: "Submitted by owner for verification", timestamp: new Date() }],
    verification: {
      photosSubmitted: (data.photos?.length ?? 0) > 0,
      listingReviewed: false,
      ownerIdentityChecked: false,
      authorisationChecked: false,
      simulated: true,
    },
  });

  if (!isDraft) {
    const owner = await User.findById(ownerId).select("name email").lean();
    if (owner) {
      await Promise.allSettled([
        emailService.sendPropertyVerificationEmail({ owner, listing, status: "submitted" }),
        emailService.sendAdminAlertEmail({
          subject: `New Property Submitted: ${listing.title}`,
          title: "New Property Verification Request",
          bodyHtml: `<p><strong>${owner.name}</strong> submitted <strong>${listing.title}</strong> (${listing.area}, ${listing.city}) with ${listing.documentDetails?.length || 0} document(s).</p>`,
          eventKey: `admin_prop_submit:${listing._id}:${Date.now()}`,
        }),
      ]);
    }
  }

  return sanitizeListing(listing, true, true);
}

async function updatePG(listing, data) {
  const wasResubmitted =
    data.verificationStatus === "submitted" &&
    ["draft", "rejected", "resubmission_required"].includes(listing.verificationStatus);

  Object.assign(listing, data);
  if (data.photos) {
    listing.verification.photosSubmitted = data.photos.length > 0;
  }
  if (wasResubmitted) {
    listing.status = "pending";
    listing.verificationStatus = "submitted";
    listing.approvalHistory = [
      ...(listing.approvalHistory || []),
      { status: "submitted", reason: "", notes: "Resubmitted by owner", timestamp: new Date() },
    ];
  }
  await listing.save();

  if (wasResubmitted) {
    const owner = await User.findById(listing.owner).select("name email").lean();
    if (owner) {
      await Promise.allSettled([
        emailService.sendPropertyVerificationEmail({ owner, listing, status: "submitted" }),
        emailService.sendAdminAlertEmail({
          subject: `Property Resubmitted: ${listing.title}`,
          title: "Property Verification Resubmission",
          bodyHtml: `<p><strong>${owner.name}</strong> resubmitted <strong>${listing.title}</strong> (${listing.area}, ${listing.city}) for review.</p>`,
          eventKey: `admin_prop_resubmit:${listing._id}:${Date.now()}`,
        }),
      ]);
    }
  }

  return sanitizeListing(listing, true, true);
}

async function updatePGStatus(listing, nextStatus) {
  if (["draft", "pending", "rejected"].includes(listing.status)) {
    throw new BadRequestError("Listing must be approved by an admin before changing availability status");
  }
  if (nextStatus === "approved" && listing.status !== "paused") {
    throw new BadRequestError("Only paused listings can be resumed to approved");
  }
  listing.status = nextStatus;
  listing.availability = nextStatus === "approved";
  await listing.save();
  return sanitizeListing(listing, true);
}

export { listPublicPGs, listMyPGs, getPGById, createPG, updatePG, updatePGStatus, sanitizeListing };
