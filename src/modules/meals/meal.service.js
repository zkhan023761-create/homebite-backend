import { BadRequestError, ForbiddenError, NotFoundError } from "@rheajs/core";
import { CookProfile, MealPlan, MealRequest, MenuItem, Notification } from "../../models/index.js";
import { paginatedResult, parsePagination } from "../../utils/pagination.js";
import { getCookProfileForUser } from "../menu/menu.service.js";

async function listMyMealRequests(user, query) {
  const { page, limit, skip } = parsePagination(query);
  let filter;
  if (user.role === "cook") {
    const cook = await CookProfile.findOne({ user: user.id }).lean();
    if (!cook) return paginatedResult([], 0, page, limit);
    filter = { cook: cook._id };
  } else {
    filter = { tenant: user.id };
  }
  if (query.status) filter.status = query.status;

  const tenantFields = user.role === "cook" ? "name city phone email" : "name city";

  const [rows, total] = await Promise.all([
    MealRequest.find(filter)
      .populate("tenant", tenantFields)
      .populate("cook", "kitchenName areaServed vegType photos timeSlots")
      .populate("menuItem", "items mealType price")
      .populate("mealPlan", "type mealsPerDay price")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    MealRequest.countDocuments(filter),
  ]);

  return paginatedResult(
    rows.map((r) => ({ ...r, id: r._id.toString() })),
    total,
    page,
    limit,
  );
}

async function createMealPlan(userId, data) {
  const cook = await getCookProfileForUser(userId);
  const plan = await MealPlan.create({ ...data, cook: cook._id });
  return { ...plan.toObject(), id: plan._id.toString() };
}

async function createMealRequest(tenantId, { cook: cookId, menuItem, mealPlan, notes }) {
  const cook = await CookProfile.findById(cookId);
  if (!cook || cook.status !== "approved") {
    throw new NotFoundError("Approved cook not found");
  }

  if (menuItem) {
    const item = await MenuItem.findById(menuItem);
    if (!item || item.cook.toString() !== cook._id.toString()) {
      throw new BadRequestError("Menu item does not belong to this cook");
    }
  }

  if (mealPlan) {
    const plan = await MealPlan.findById(mealPlan);
    if (!plan || plan.cook.toString() !== cook._id.toString()) {
      throw new BadRequestError("Meal plan does not belong to this cook");
    }
  }

  const reqDoc = await MealRequest.create({
    tenant: tenantId,
    cook: cook._id,
    menuItem: menuItem ?? null,
    mealPlan: mealPlan ?? null,
    notes: notes ?? "",
    status: "pending",
  });

  await Notification.create({
    user: cook.user,
    type: "meal_request",
    text: "You received a new meal request.",
  });

  return { ...reqDoc.toObject(), id: reqDoc._id.toString() };
}

async function updateMealRequestStatus(requestId, cookUserId, status) {
  const cook = await getCookProfileForUser(cookUserId);
  const reqDoc = await MealRequest.findById(requestId);
  if (!reqDoc) throw new NotFoundError("Meal request not found");
  if (reqDoc.cook.toString() !== cook._id.toString()) {
    throw new ForbiddenError("You can only update meal requests for your own kitchen");
  }

  reqDoc.status = status;
  await reqDoc.save();

  await Notification.create({
    user: reqDoc.tenant,
    type: "meal_request_status",
    text: `Your meal request status is now ${status}.`,
  });

  return { ...reqDoc.toObject(), id: reqDoc._id.toString() };
}

export { listMyMealRequests, createMealPlan, createMealRequest, updateMealRequestStatus };
