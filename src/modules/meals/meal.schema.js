import { z } from "@rheajs/core";
import { zObjectId } from "../../utils/objectId.js";

const createMealPlanSchema = z.object({
  type: z.enum(["single", "weekly", "monthly"]),
  mealsPerDay: z.coerce.number().int().min(1).max(4),
  price: z.coerce.number().min(1),
});

const createMealRequestSchema = z
  .object({
    cook: zObjectId,
    menuItem: zObjectId.optional().nullable(),
    mealPlan: zObjectId.optional().nullable(),
    notes: z.string().trim().max(500).optional().default(""),
  })
  .refine((v) => Boolean(v.menuItem || v.mealPlan), {
    message: "Either menuItem or mealPlan is required",
  });

const updateMealRequestSchema = z.object({
  status: z.enum(["accepted", "preparing", "completed", "rejected"]),
});

export { createMealPlanSchema, createMealRequestSchema, updateMealRequestSchema };
