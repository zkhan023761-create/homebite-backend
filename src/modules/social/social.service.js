import { ConflictError, ForbiddenError, NotFoundError } from "@rheajs/core";
import { CookProfile, Enquiry, MealRequest, Notification, PGListing, Report, Review } from "../../models/index.js";
import { paginatedResult, parsePagination } from "../../utils/pagination.js";

async function listPublicReviews(query) {
  const { page, limit, skip } = parsePagination(query);
  const filter = {
    comment: { $ne: "" },
    $or: [{ status: "approved" }, { status: { $exists: false } }],
  };
  const [rows, total] = await Promise.all([
    Review.find(filter)
      .populate("author", "name role city")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Review.countDocuments(filter),
  ]);
  return paginatedResult(
    rows.map((r) => ({
      id: r._id.toString(),
      targetType: r.targetType,
      rating: r.rating,
      comment: r.comment,
      sample: Boolean(r.sample),
      createdAt: r.createdAt,
      author: r.author
        ? {
            id: r.author._id?.toString?.() || "",
            name: r.author.name,
            role: r.author.role,
            city: r.author.city || "",
          }
        : null,
    })),
    total,
    page,
    limit,
  );
}

async function createPlatformReview(authorId, { rating, comment }) {
  const review = await Review.findOneAndUpdate(
    { author: authorId, targetType: "platform", targetId: authorId },
    { $set: { rating, comment, status: "pending", reviewedAt: null } },
    { upsert: true, new: true },
  );
  return { ...review.toObject(), id: review._id.toString() };
}

async function createReview(authorId, { targetType, targetId, rating, comment }) {
  if (targetType === "listing") {
    const listing = await PGListing.findById(targetId).lean();
    if (!listing) throw new NotFoundError("PG listing not found");
    const eligible = await Enquiry.exists({ tenant: authorId, listing: targetId, status: "accepted" });
    if (!eligible) {
      throw new ForbiddenError("You can only review a PG listing after an accepted enquiry");
    }
  } else {
    const cook = await CookProfile.findById(targetId).lean();
    if (!cook) throw new NotFoundError("Cook profile not found");
    const eligible = await MealRequest.exists({ tenant: authorId, cook: targetId, status: "completed" });
    if (!eligible) {
      throw new ForbiddenError("You can only review a cook after a completed meal request");
    }
  }

  const existing = await Review.findOne({ author: authorId, targetType, targetId }).lean();
  if (existing) {
    throw new ConflictError("You have already reviewed this target");
  }

  let review;
  try {
    review = await Review.create({
      author: authorId,
      targetType,
      targetId,
      rating,
      comment,
      status: "pending",
    });
  } catch (err) {
    if (err?.code === 11000) throw new ConflictError("You have already reviewed this target");
    throw err;
  }

  return { ...review.toObject(), id: review._id.toString() };
}

async function createReport(reporterId, data) {
  const report = await Report.create({ ...data, reporter: reporterId, status: "open" });
  return { ...report.toObject(), id: report._id.toString() };
}

async function listNotifications(userId, query) {
  const { page, limit, skip } = parsePagination(query);
  const [rows, total] = await Promise.all([
    Notification.find({ user: userId }).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Notification.countDocuments({ user: userId }),
  ]);
  return paginatedResult(
    rows.map((n) => ({ ...n, id: n._id.toString() })),
    total,
    page,
    limit,
  );
}

async function markNotificationRead(id, userId) {
  const notif = await Notification.findById(id);
  if (!notif) throw new NotFoundError("Notification not found");
  if (notif.user.toString() !== userId) {
    throw new ForbiddenError("You can only mark your own notifications as read");
  }
  notif.read = true;
  await notif.save();
  return { ...notif.toObject(), id: notif._id.toString() };
}

export { listPublicReviews, createPlatformReview, createReview, createReport, listNotifications, markNotificationRead };
