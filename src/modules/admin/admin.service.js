import { NotFoundError } from "@rheajs/core";
import { emailService } from "../../services/email.service.js";
import {
  AuditLog,
  CookProfile,
  EmailLog,
  Enquiry,
  MealPlan,
  MealRequest,
  MenuItem,
  Notification,
  PGListing,
  Report,
  Review,
  User,
} from "../../models/index.js";
import { paginatedResult, parsePagination } from "../../utils/pagination.js";
import { redactUserContact } from "../../utils/privacy.js";

async function listPending(query) {
  const { page, limit, skip } = parsePagination(query);
  const [listings, cooks, totalListings, totalCooks] = await Promise.all([
    PGListing.find({ status: "pending" })
      .populate("owner", "name email phone role city")
      .sort({ createdAt: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    CookProfile.find({ status: "pending" })
      .populate("user", "name email phone role city")
      .sort({ createdAt: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    PGListing.countDocuments({ status: "pending" }),
    CookProfile.countDocuments({ status: "pending" }),
  ]);

  return {
    listings: listings.map((l) => ({ ...l, id: l._id.toString(), owner: redactUserContact(l.owner, true) })),
    cooks: cooks.map((c) => ({ ...c, id: c._id.toString(), user: redactUserContact(c.user, true) })),
    pagination: { page, limit, totalListings, totalCooks },
  };
}

async function getSubmissionById(id) {
  const listing = await PGListing.findById(id).populate("owner", "name email phone role city").lean();
  if (listing) {
    return {
      targetType: "listing",
      record: { ...listing, id: listing._id.toString(), owner: redactUserContact(listing.owner, true) },
    };
  }
  const cook = await CookProfile.findById(id).populate("user", "name email phone role city").lean();
  if (cook) {
    const [menuItems, mealPlans] = await Promise.all([
      MenuItem.find({ cook: cook._id }).lean(),
      MealPlan.find({ cook: cook._id }).lean(),
    ]);
    return {
      targetType: "cook",
      record: {
        ...cook,
        id: cook._id.toString(),
        user: redactUserContact(cook.user, true),
        menuItems: menuItems.map((m) => ({ ...m, id: m._id.toString() })),
        mealPlans: mealPlans.map((p) => ({ ...p, id: p._id.toString() })),
      },
    };
  }
  throw new NotFoundError("Submission not found");
}

async function reviewSubmission(id, body, adminId = null) {
  const nextStatus = body.status ?? (body.approved === false ? "rejected" : "approved");
  const { verification, reason, notes } = body;

  let targetType = body.targetType;
  if (!targetType) {
    const isListing = await PGListing.exists({ _id: id });
    targetType = isListing ? "listing" : "cook";
  }

  if (targetType === "listing") {
    const listing = await PGListing.findById(id);
    if (!listing) throw new NotFoundError("PG listing not found");
    listing.verificationStatus = nextStatus;
    listing.status =
      nextStatus === "approved"
        ? "approved"
        : nextStatus === "rejected"
          ? "rejected"
          : "pending";
    listing.rejectedReason =
      nextStatus === "rejected" || nextStatus === "resubmission_required" ? reason || "" : "";
    listing.adminNotes = notes || "";
    listing.approvalHistory = [
      ...(listing.approvalHistory || []),
      { status: nextStatus, reason: reason || "", notes: notes || "", adminId, timestamp: new Date() },
    ];
    listing.verification = {
      photosSubmitted: verification?.photosSubmitted ?? listing.verification?.photosSubmitted ?? false,
      listingReviewed: verification?.listingReviewed ?? nextStatus === "approved",
      ownerIdentityChecked: verification?.ownerIdentityChecked ?? nextStatus === "approved",
      authorisationChecked: verification?.authorisationChecked ?? nextStatus === "approved",
      simulated: verification?.simulated ?? true,
    };
    await listing.save();
    await Promise.allSettled([
      adminId
        ? AuditLog.create({
            admin: adminId,
            action: `listing_${nextStatus}`,
            targetType: "listing",
            targetId: listing._id,
            decision: nextStatus,
            reason: reason || "",
            notes: notes || "",
          })
        : Promise.resolve(),
      Notification.create({
        user: listing.owner,
        type: "listing_review",
        text: `Your PG listing "${listing.title}" status is now ${nextStatus.replace(/_/g, " ")}.${reason ? ` Note: ${reason}` : ""}`,
      }),
    ]);
    const ownerDoc = await User.findById(listing.owner).select("email name").lean();
    if (ownerDoc?.email) {
      await emailService.sendPropertyVerificationEmail({
        owner: ownerDoc,
        listing,
        status: nextStatus,
        reason,
      });
    }
    return { ...listing.toObject(), id: listing._id.toString() };
  }

  const cook = await CookProfile.findById(id);
  if (!cook) throw new NotFoundError("Cook profile not found");
  const cookStatus = nextStatus === "approved" ? "approved" : nextStatus === "rejected" ? "rejected" : "pending";
  cook.status = cookStatus;
  cook.rejectedReason = cookStatus === "rejected" ? reason || "" : "";
  cook.adminNotes = notes || "";
  cook.verification = {
    identityChecked: verification?.identityChecked ?? cookStatus === "approved",
    registrationChecked: verification?.registrationChecked ?? cookStatus === "approved",
    simulated: verification?.simulated ?? true,
  };
  await cook.save();
  const cookUser = await User.findById(cook.user).select("email name").lean();
  await Promise.allSettled([
    adminId
      ? AuditLog.create({
          admin: adminId,
          action: `cook_${cookStatus}`,
          targetType: "cook",
          targetId: cook._id,
          decision: cookStatus,
          reason: reason || "",
          notes: notes || "",
        })
      : Promise.resolve(),
    Notification.create({
      user: cook.user,
      type: "cook_review",
      text: `Your kitchen "${cook.kitchenName}" was ${cookStatus} by an admin.`,
    }),
    cookUser?.email
      ? emailService.sendEmail({
          to: cookUser.email,
          template: `cook_${cookStatus}`,
          subject: `Your HomeBite Kitchen "${cook.kitchenName}" was ${cookStatus}`,
          html: `<p>Hi ${cookUser.name || "Cook"},</p>
            <p>Your home kitchen <strong>${cook.kitchenName}</strong> was <strong>${cookStatus}</strong> by an admin.</p>
            ${reason ? `<p><strong>Reason:</strong> ${reason}</p>` : ""}`,
        })
      : Promise.resolve(),
  ]);
  return { ...cook.toObject(), id: cook._id.toString() };
}

async function listReports(query) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {};
  if (query.status && query.status !== "all") filter.status = query.status;

  const [rows, total] = await Promise.all([
    Report.find(filter).populate("reporter", "name email role").sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Report.countDocuments(filter),
  ]);

  return paginatedResult(
    rows.map((r) => ({ ...r, id: r._id.toString() })),
    total,
    page,
    limit,
  );
}

async function updateReport(id, { status, resolutionNote }) {
  const report = await Report.findById(id);
  if (!report) throw new NotFoundError("Report not found");
  report.status = status;
  if (resolutionNote !== undefined) report.resolutionNote = resolutionNote;
  await report.save();
  return { ...report.toObject(), id: report._id.toString() };
}

async function listUsers(query) {
  const { page, limit, skip } = parsePagination(query);
  const filter = { role: { $ne: "admin" } };
  if (query.role && query.role !== "all" && query.role !== "admin") filter.role = query.role;
  if (query.q && query.q.trim()) {
    const rx = new RegExp(query.q.trim(), "i");
    filter.$or = [{ name: rx }, { email: rx }, { phone: rx }, { city: rx }];
  }

  const [rows, total] = await Promise.all([
    User.find(filter)
      .select("name email phone role city blocked sample createdAt")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    User.countDocuments(filter),
  ]);

  return paginatedResult(
    rows.map((u) => ({ ...u, id: u._id.toString() })),
    total,
    page,
    limit,
  );
}

async function updateUserBlocked(id, blocked) {
  const user = await User.findByIdAndUpdate(
    id,
    { $set: { blocked } },
    { new: true, select: "name email phone role city blocked sample createdAt" },
  ).lean();
  if (!user) throw new NotFoundError("User not found");
  return { ...user, id: user._id.toString() };
}

async function getAdminStats() {
  const [users, listings, cooks, enquiries, mealRequests, mealSubscriptions, openReports] =
    await Promise.all([
      User.aggregate([{ $group: { _id: "$role", count: { $sum: 1 } } }]),
      PGListing.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      CookProfile.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
      Enquiry.countDocuments(),
      MealRequest.countDocuments(),
      MealRequest.countDocuments({ mealPlan: { $ne: null } }),
      Report.countDocuments({ status: "open" }),
    ]);

  const toMap = (arr) => Object.fromEntries(arr.map((x) => [x._id, x.count]));
  const usersByRole = toMap(users);
  const listingsByStatus = toMap(listings);
  const cooksByStatus = toMap(cooks);
  const totalUsers =
    (usersByRole.tenant || 0) + (usersByRole.owner || 0) + (usersByRole.cook || 0);

  return {
    usersByRole,
    listingsByStatus,
    cooksByStatus,
    totalUsers,
    pendingPGs: listingsByStatus.pending || 0,
    pendingCooks: cooksByStatus.pending || 0,
    enquiries,
    mealRequests,
    mealSubscriptions,
    openReports,
  };
}

async function listAllEnquiries(query) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {};
  if (query.status && query.status !== "all") filter.status = query.status;
  if (query.q && query.q.trim()) {
    const rx = new RegExp(query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const [matchingUsers, matchingListings] = await Promise.all([
      User.find({ $or: [{ name: rx }, { email: rx }, { phone: rx }, { city: rx }] }).select("_id").lean(),
      PGListing.find({ $or: [{ title: rx }, { area: rx }, { city: rx }] }).select("_id").lean(),
    ]);
    filter.$or = [
      { message: rx },
      { tenant: { $in: matchingUsers.map((u) => u._id) } },
      { owner: { $in: matchingUsers.map((u) => u._id) } },
      { listing: { $in: matchingListings.map((l) => l._id) } },
    ];
  }

  const [rows, total] = await Promise.all([
    Enquiry.find(filter)
      .populate("tenant", "name email phone city workOrStudyPlace")
      .populate("owner", "name email phone city")
      .populate("listing", "title area city rent deposit category roomType address")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Enquiry.countDocuments(filter),
  ]);

  return paginatedResult(
    rows.map((r) => ({
      ...r,
      id: r._id.toString(),
      tenant: redactUserContact(r.tenant, true),
      owner: redactUserContact(r.owner, true),
    })),
    total,
    page,
    limit,
  );
}

async function listReviews(query) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {};
  if (query.status && query.status !== "all") {
    filter.status = query.status;
  }

  const [rows, total, pendingCount] = await Promise.all([
    Review.find(filter)
      .populate("author", "name email role city")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Review.countDocuments(filter),
    Review.countDocuments({ status: "pending" }),
  ]);

  return {
    ...paginatedResult(
      rows.map((r) => ({
        id: r._id.toString(),
        targetType: r.targetType,
        targetId: r.targetId?.toString?.() || "",
        rating: r.rating,
        comment: r.comment,
        status: r.status || "approved",
        sample: Boolean(r.sample),
        createdAt: r.createdAt,
        author: r.author
          ? {
              id: r.author._id?.toString?.() || "",
              name: r.author.name,
              email: r.author.email || "",
              role: r.author.role,
              city: r.author.city || "",
            }
          : null,
      })),
      total,
      page,
      limit,
    ),
    pendingCount,
  };
}

async function moderateReview(reviewId, { status }) {
  const review = await Review.findById(reviewId);
  if (!review) throw new NotFoundError("Review not found");

  review.status = status;
  review.reviewedAt = new Date();
  await review.save();

  if (review.targetType === "cook") {
    const stats = await Review.aggregate([
      {
        $match: {
          targetType: "cook",
          targetId: review.targetId,
          $or: [{ status: "approved" }, { status: { $exists: false } }],
        },
      },
      { $group: { _id: null, avg: { $avg: "$rating" }, count: { $sum: 1 } } },
    ]);
    await CookProfile.updateOne(
      { _id: review.targetId },
      {
        $set: {
          avgRating: stats[0] ? Math.round(stats[0].avg * 10) / 10 : 0,
          reviewCount: stats[0]?.count || 0,
        },
      },
    );
  }

  if (review.author) {
    await Notification.create({
      user: review.author,
      type: "review_moderation",
      text:
        status === "approved"
          ? "Review published on HomeBite: An admin approved your review and it is now live on the HomeBite home page."
          : "Review not approved: Your submitted review was not approved by moderation.",
    });
  }

  return { ...review.toObject(), id: review._id.toString() };
}

async function listEmailLogs(query) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {};
  if (query.status && query.status !== "all") filter.status = query.status;
  if (query.template && query.template !== "all") filter.template = query.template;
  if (query.q && query.q.trim()) {
    const rx = new RegExp(query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = [{ to: rx }, { subject: rx }, { template: rx }];
  }

  const [rows, total] = await Promise.all([
    EmailLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    EmailLog.countDocuments(filter),
  ]);

  return paginatedResult(
    rows.map((r) => ({ ...r, id: r._id.toString() })),
    total,
    page,
    limit,
  );
}

async function listAuditLogs(query) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {};
  if (query.targetType && query.targetType !== "all") filter.targetType = query.targetType;
  if (query.decision && query.decision !== "all") filter.decision = query.decision;

  const [rows, total] = await Promise.all([
    AuditLog.find(filter)
      .populate("admin", "name email")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    AuditLog.countDocuments(filter),
  ]);

  return paginatedResult(
    rows.map((r) => ({ ...r, id: r._id.toString() })),
    total,
    page,
    limit,
  );
}

export {
  listPending,
  getSubmissionById,
  reviewSubmission,
  listReports,
  updateReport,
  listUsers,
  updateUserBlocked,
  listAllEnquiries,
  getAdminStats,
  listReviews,
  moderateReview,
  listEmailLogs,
  listAuditLogs,
};
