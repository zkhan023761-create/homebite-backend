import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "@rheajs/core";
import { CookProfile, MealRequest, MenuItem, Skip } from "../../models/index.js";

const DEFAULT_MEAL_HOUR = {
  breakfast: { hour: 8, minute: 0, label: "08:00" },
  lunch: { hour: 13, minute: 0, label: "13:00" },
  dinner: { hour: 20, minute: 0, label: "20:00" },
};

function toDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function resolveMealStartTime(timeSlots = [], mealType) {
  for (const slot of timeSlots || []) {
    const match = String(slot).match(/(\d{1,2}):(\d{2})/);
    if (!match) continue;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (mealType === "breakfast" && hour < 11) return { hour, minute, label: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}` };
    if (mealType === "lunch" && hour >= 11 && hour < 17) return { hour, minute, label: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}` };
    if (mealType === "dinner" && hour >= 17) return { hour, minute, label: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}` };
  }
  return DEFAULT_MEAL_HOUR[mealType];
}

function getScheduledAndCutOff(dateStr, mealType, timeSlots, cutOffHoursBefore = 12) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const start = resolveMealStartTime(timeSlots, mealType);
  const scheduledTime = new Date(y, m - 1, d, start.hour, start.minute, 0, 0);
  const cutOffTime = new Date(scheduledTime.getTime() - Number(cutOffHoursBefore ?? 12) * 3600_000);
  return { scheduledTime, cutOffTime, scheduledLabel: start.label };
}

function getPlanMealTypes(mealsPerDay = 2) {
  if (mealsPerDay <= 1) return ["lunch"];
  if (mealsPerDay === 2) return ["lunch", "dinner"];
  return ["breakfast", "lunch", "dinner"];
}

function computePricePerMeal(request, matchedMenuItem) {
  if (request.menuItem?.price !== undefined) return Number(request.menuItem.price);
  if (request.mealPlan?.price !== undefined) {
    const days = request.mealPlan.type === "monthly" ? 30 : request.mealPlan.type === "weekly" ? 7 : 1;
    const mpd = Math.max(1, Number(request.mealPlan.mealsPerDay || 1));
    return Math.round(Number(request.mealPlan.price) / (days * mpd));
  }
  if (matchedMenuItem?.price !== undefined) return Number(matchedMenuItem.price);
  return 0;
}

async function resolveMealConfig(request, mealType) {
  let menuItem = request.menuItem && typeof request.menuItem === "object" ? request.menuItem : null;
  if (!menuItem) {
    menuItem = await MenuItem.findOne({ cook: request.cook._id || request.cook, mealType, available: true }).lean();
  }
  return {
    menuItem,
    cutOffHoursBefore: Number(menuItem?.cutOffHoursBefore ?? 12),
    maxSkipsPerMonth: Number(menuItem?.maxSkipsPerMonth ?? 4),
    pricePerMeal: computePricePerMeal(request, menuItem),
  };
}

async function createSkip(tenantId, { requestId, date, mealType }, now = new Date()) {
  const request = await MealRequest.findById(requestId)
    .populate("cook", "kitchenName timeSlots")
    .populate("menuItem")
    .populate("mealPlan")
    .lean();

  if (!request) throw new NotFoundError("Meal request not found");
  if (request.tenant.toString() !== tenantId) {
    throw new ForbiddenError("You can only skip meals on your own subscription");
  }
  if (request.status !== "accepted") {
    throw new BadRequestError("You can only skip meals on an accepted meal subscription");
  }
  if (!request.menuItem && !request.mealPlan) {
    throw new BadRequestError("Target is not a valid meal subscription");
  }
  if (request.menuItem && request.menuItem.mealType !== mealType) {
    throw new BadRequestError(`This subscription is only for ${request.menuItem.mealType}`);
  }

  const todayStr = toDateStr(now);
  if (date < todayStr) {
    throw new BadRequestError("Cannot skip a meal for a past date");
  }

  const { menuItem, cutOffHoursBefore, maxSkipsPerMonth, pricePerMeal } = await resolveMealConfig(request, mealType);
  const { cutOffTime, scheduledLabel } = getScheduledAndCutOff(date, mealType, request.cook?.timeSlots, cutOffHoursBefore);

  if (now.getTime() >= cutOffTime.getTime()) {
    throw new BadRequestError(
      `Cut-off time (${cutOffHoursBefore}h before ${scheduledLabel}) has passed for ${mealType} on ${date}`,
    );
  }

  const duplicate = await Skip.findOne({ requestId, date, mealType, status: "active" }).lean();
  if (duplicate) {
    throw new ConflictError("This meal is already skipped for the selected date");
  }

  const monthPrefix = date.slice(0, 7);
  const monthlyActiveCount = await Skip.countDocuments({
    requestId,
    status: "active",
    date: { $regex: `^${monthPrefix}` },
  });
  if (monthlyActiveCount >= maxSkipsPerMonth) {
    throw new BadRequestError(`Monthly skip limit (${maxSkipsPerMonth}) reached for ${monthPrefix}`);
  }

  let skip;
  try {
    skip = await Skip.create({
      requestId,
      tenantId,
      cookId: request.cook._id || request.cook,
      mealId: menuItem?._id || null,
      date,
      mealType,
      creditAmount: pricePerMeal,
      status: "active",
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw new ConflictError("This meal is already skipped for the selected date");
    }
    throw err;
  }

  return {
    ...skip.toObject(),
    id: skip._id.toString(),
    cutOffTime: cutOffTime.toISOString(),
    scheduledTime: scheduledLabel,
    simulated: true,
  };
}

async function undoSkip(skipId, tenantId, now = new Date()) {
  const skip = await Skip.findById(skipId);
  if (!skip) throw new NotFoundError("Skip record not found");
  if (skip.tenantId.toString() !== tenantId) {
    throw new ForbiddenError("You can only undo your own skip");
  }
  if (skip.status !== "active") {
    throw new BadRequestError("This skip is already cancelled");
  }

  const [cook, menuItem] = await Promise.all([
    CookProfile.findById(skip.cookId, "timeSlots").lean(),
    skip.mealId ? MenuItem.findById(skip.mealId, "cutOffHoursBefore").lean() : null,
  ]);

  const cutOffHoursBefore = Number(menuItem?.cutOffHoursBefore ?? 12);
  const { cutOffTime } = getScheduledAndCutOff(skip.date, skip.mealType, cook?.timeSlots, cutOffHoursBefore);

  if (now.getTime() >= cutOffTime.getTime()) {
    throw new BadRequestError("Cut-off time has passed; this skip can no longer be undone");
  }

  skip.status = "cancelled";
  await skip.save();
  return { ...skip.toObject(), id: skip._id.toString() };
}

async function listMySkips(tenantId, now = new Date()) {
  const todayStr = toDateStr(now);
  const monthPrefix = todayStr.slice(0, 7);

  const skips = await Skip.find({ tenantId })
    .populate("cookId", "kitchenName timeSlots")
    .populate("mealId", "mealType price cutOffHoursBefore maxSkipsPerMonth")
    .sort({ date: 1, createdAt: -1 })
    .lean();

  const activeSkips = skips.filter((s) => s.status === "active");
  const upcomingSkips = activeSkips.filter((s) => s.date >= todayStr);
  const activeCredits = activeSkips.reduce((sum, s) => sum + Number(s.creditAmount || 0), 0);
  const monthlySkipsUsed = activeSkips.filter((s) => s.date.startsWith(monthPrefix)).length;

  const firstMax = skips.find((s) => s.mealId?.maxSkipsPerMonth !== undefined)?.mealId?.maxSkipsPerMonth;
  const maxSkipsPerMonth = Number(firstMax ?? 4);
  const remainingSkips = Math.max(0, maxSkipsPerMonth - monthlySkipsUsed);

  return {
    skips: skips.map((s) => {
      const cutOffHours = Number(s.mealId?.cutOffHoursBefore ?? 12);
      const { cutOffTime, scheduledLabel } = getScheduledAndCutOff(
        s.date,
        s.mealType,
        s.cookId?.timeSlots,
        cutOffHours,
      );
      return {
        ...s,
        id: s._id.toString(),
        scheduledTime: scheduledLabel,
        cutOffTime: cutOffTime.toISOString(),
        canUndo: s.status === "active" && now.getTime() < cutOffTime.getTime(),
      };
    }),
    upcomingSkips: upcomingSkips.map((s) => ({ ...s, id: s._id.toString() })),
    activeCredits,
    monthlySkipsUsed,
    remainingSkips,
    maxSkipsPerMonth,
    simulated: true,
  };
}

async function getCookTodaySkips(userId, now = new Date()) {
  const cook = await CookProfile.findOne({ user: userId }).lean();
  if (!cook) throw new NotFoundError("Cook profile not found");

  const todayStr = toDateStr(now);
  const tomorrowDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const tomorrowStr = toDateStr(tomorrowDate);

  const [acceptedRequests, activeSkips] = await Promise.all([
    MealRequest.find({ cook: cook._id, status: "accepted" })
      .populate("menuItem", "mealType")
      .populate("mealPlan", "mealsPerDay")
      .lean(),
    Skip.find({ cookId: cook._id, status: "active", date: { $in: [todayStr, tomorrowStr] } })
      .select("date mealType creditAmount status createdAt")
      .sort({ date: 1, mealType: 1 })
      .lean(),
  ]);

  const scheduledCounts = { breakfast: 0, lunch: 0, dinner: 0 };
  for (const req of acceptedRequests) {
    if (req.menuItem?.mealType && scheduledCounts[req.menuItem.mealType] !== undefined) {
      scheduledCounts[req.menuItem.mealType] += 1;
    } else if (req.mealPlan) {
      for (const mt of getPlanMealTypes(req.mealPlan.mealsPerDay)) {
        scheduledCounts[mt] += 1;
      }
    }
  }

  function buildDaySummary(dateStr) {
    const daySkips = activeSkips.filter((s) => s.date === dateStr);
    const breakdown = {
      breakfast: { scheduled: scheduledCounts.breakfast, skipped: 0, remaining: scheduledCounts.breakfast },
      lunch: { scheduled: scheduledCounts.lunch, skipped: 0, remaining: scheduledCounts.lunch },
      dinner: { scheduled: scheduledCounts.dinner, skipped: 0, remaining: scheduledCounts.dinner },
    };
    for (const s of daySkips) {
      if (breakdown[s.mealType]) {
        breakdown[s.mealType].skipped += 1;
        breakdown[s.mealType].remaining = Math.max(0, breakdown[s.mealType].scheduled - breakdown[s.mealType].skipped);
      }
    }
    const totalScheduled = scheduledCounts.breakfast + scheduledCounts.lunch + scheduledCounts.dinner;
    const totalSkipped = daySkips.length;
    const remainingToPrepare = Math.max(0, totalScheduled - totalSkipped);
    return {
      date: dateStr,
      totalScheduled,
      totalSkipped,
      remainingToPrepare,
      breakdown,
      skips: daySkips.map((s) => ({
        id: s._id.toString(),
        date: s.date,
        mealType: s.mealType,
        status: s.status,
      })),
    };
  }

  return {
    today: buildDaySummary(todayStr),
    tomorrow: buildDaySummary(tomorrowStr),
  };
}

export { createSkip, undoSkip, listMySkips, getCookTodaySkips, getScheduledAndCutOff };
