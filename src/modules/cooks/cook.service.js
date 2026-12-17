import { NotFoundError } from "@rheajs/core";
import { CookProfile, MealPlan, MealRequest, MenuItem, Review, User } from "../../models/index.js";
import { paginatedResult, parsePagination } from "../../utils/pagination.js";
import { redactUserContact } from "../../utils/privacy.js";

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sanitizeCook(doc, allowContact = false) {
  const obj = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  obj.id = obj._id.toString();
  if (obj.user && typeof obj.user === "object") {
    obj.user = redactUserContact(obj.user, allowContact);
  }
  return obj;
}

async function listPublicCooks(query) {
  const { page, limit, skip } = parsePagination(query);
  // Business rule: only approved cooks appear in public search.
  const filter = { status: "approved" };

  const areaText = (query.area || "").trim();
  if (areaText) {
    const rx = new RegExp(escapeRegex(areaText), "i");
    const matchingUsers = await User.find({ city: rx }).distinct("_id");
    filter.$or = [
      { areaServed: { $elemMatch: { $regex: rx } } },
      { kitchenName: rx },
      { cuisine: { $elemMatch: { $regex: rx } } },
      { languages: { $elemMatch: { $regex: rx } } },
      ...(matchingUsers.length > 0 ? [{ user: { $in: matchingUsers } }] : []),
    ];
  }
  if (query.city) {
    const cityRx = new RegExp(escapeRegex(query.city), "i");
    const cityUsers = await User.find({ city: cityRx }).distinct("_id");
    filter.user = { $in: cityUsers };
  }
  if (query.vegType) filter.vegType = query.vegType;
  if (query.rating !== undefined) filter.avgRating = { $gte: query.rating };

  if (query.price !== undefined) {
    const [menuCookIds, planCookIds] = await Promise.all([
      MenuItem.distinct("cook", { price: { $lte: query.price }, available: true }),
      MealPlan.distinct("cook", { price: { $lte: query.price } }),
    ]);
    const allowedIds = [...new Set([...menuCookIds.map(String), ...planCookIds.map(String)])];
    filter._id = { $in: allowedIds };
  }

  const [rows, total] = await Promise.all([
    CookProfile.find(filter)
      .populate("user", "name role city")
      .sort({ avgRating: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    CookProfile.countDocuments(filter),
  ]);

  return paginatedResult(
    rows.map((r) => sanitizeCook(r, false)),
    total,
    page,
    limit,
  );
}

async function getCookById(id, viewer) {
  const cook = await CookProfile.findById(id).populate("user", "name role city").lean();
  if (!cook) throw new NotFoundError("Cook profile not found");

  const ownerId = cook.user?._id?.toString();
  const isOwner = viewer && ownerId === viewer.id;
  const isAdmin = viewer && viewer.role === "admin";
  if (cook.status !== "approved" && !isOwner && !isAdmin) {
    throw new NotFoundError("Cook profile not found");
  }

  const [menuItems, mealPlans, reviews] = await Promise.all([
    MenuItem.find({ cook: cook._id, available: true }).sort({ createdAt: -1 }).limit(100).lean(),
    MealPlan.find({ cook: cook._id }).sort({ price: 1 }).lean(),
    Review.find({
      targetType: "cook",
      targetId: cook._id,
      $or: [{ status: "approved" }, { status: { $exists: false } }],
    })
      .populate("author", "name")
      .sort({ createdAt: -1 })
      .limit(20)
      .lean(),
  ]);

  return {
    ...sanitizeCook(cook, Boolean(isOwner || isAdmin)),
    menuItems: menuItems.map((m) => ({ ...m, id: m._id.toString() })),
    mealPlans: mealPlans.map((p) => ({ ...p, id: p._id.toString() })),
    reviews: reviews.map((r) => ({ ...r, id: r._id.toString() })),
  };
}

async function getMyCookProfile(userId) {
  const cook = await CookProfile.findOne({ user: userId }).lean();
  if (!cook) return null;
  return sanitizeCook(cook, true);
}

async function upsertCookProfile(userId, data) {
  const existing = await CookProfile.findOne({ user: userId });
  if (existing) {
    Object.assign(existing, data);
    await existing.save();
    return sanitizeCook(existing, true);
  }

  const created = await CookProfile.create({
    ...data,
    user: userId,
    status: "pending",
    verification: {
      identityChecked: false,
      registrationChecked: false,
      simulated: true,
    },
  });
  return sanitizeCook(created, true);
}

async function getCookEarnings(userId) {
  const cook = await CookProfile.findOne({ user: userId }).lean();
  if (!cook) {
    return {
      cookId: null,
      completedOrders: 0,
      activeOrders: 0,
      totalEarnings: 0,
      todayEarnings: 0,
      weekEarnings: 0,
      monthEarnings: 0,
      orders: [],
      currency: "INR",
      simulated: true,
    };
  }

  const completed = await MealRequest.find({ cook: cook._id, status: "completed" })
    .populate("tenant", "name")
    .populate("menuItem", "price mealType items")
    .populate("mealPlan", "price type mealsPerDay")
    .sort({ updatedAt: -1 })
    .lean();

  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfWeek = new Date(now.getTime() - 7 * 86_400_000);
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  let totalEarnings = 0;
  let todayEarnings = 0;
  let weekEarnings = 0;
  let monthEarnings = 0;

  const orders = completed.map((req) => {
    const amount = (req.menuItem?.price ?? 0) + (req.mealPlan?.price ?? 0);
    const dt = new Date(req.updatedAt || req.createdAt);
    totalEarnings += amount;
    if (dt >= startOfDay) todayEarnings += amount;
    if (dt >= startOfWeek) weekEarnings += amount;
    if (dt >= startOfMonth) monthEarnings += amount;
    return {
      id: req._id.toString(),
      date: dt,
      tenantName: (req.tenant?.name || "Customer").split(" ")[0],
      amount,
      summary: req.menuItem ? req.menuItem.items?.join(", ") : `${req.mealPlan?.type || "meal"} plan`,
    };
  });

  const pendingCount = await MealRequest.countDocuments({
    cook: cook._id,
    status: { $in: ["pending", "accepted", "preparing"] },
  });

  return {
    cookId: cook._id.toString(),
    completedOrders: completed.length,
    activeOrders: pendingCount,
    totalEarnings,
    todayEarnings,
    weekEarnings,
    monthEarnings,
    orders,
    currency: "INR",
    simulated: true,
  };
}

export { listPublicCooks, getCookById, getMyCookProfile, upsertCookProfile, getCookEarnings, sanitizeCook };
