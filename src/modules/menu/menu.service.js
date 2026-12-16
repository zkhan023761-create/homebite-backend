import { ForbiddenError, NotFoundError } from "@rheajs/core";
import { CookProfile, MenuItem } from "../../models/index.js";

async function getCookProfileForUser(userId) {
  const cook = await CookProfile.findOne({ user: userId });
  if (!cook) throw new NotFoundError("Create a cook profile first via POST /api/cooks/profile");
  return cook;
}

async function createMenuItem(userId, data) {
  const cook = await getCookProfileForUser(userId);
  const item = await MenuItem.create({
    ...data,
    cook: cook._id,
    createdBy: data.createdBy ?? "manual",
  });
  return { ...item.toObject(), id: item._id.toString() };
}

async function updateMenuItem(menuId, userId, data) {
  const cook = await getCookProfileForUser(userId);
  const item = await MenuItem.findById(menuId);
  if (!item) throw new NotFoundError("Menu item not found");
  if (item.cook.toString() !== cook._id.toString()) {
    throw new ForbiddenError("You can only edit your own menu items");
  }
  Object.assign(item, data);
  await item.save();
  return { ...item.toObject(), id: item._id.toString() };
}

async function listMyMenuItems(userId) {
  const cook = await CookProfile.findOne({ user: userId });
  if (!cook) return [];
  const items = await MenuItem.find({ cook: cook._id }).sort({ createdAt: -1 }).lean();
  return items.map((m) => ({ ...m, id: m._id.toString() }));
}

export { createMenuItem, updateMenuItem, getCookProfileForUser, listMyMenuItems };
