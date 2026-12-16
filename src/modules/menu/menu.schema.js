import { z } from "@rheajs/core";

const createMenuItemSchema = z.object({
  items: z.array(z.string().trim().min(1).max(80)).min(1).max(30),
  mealType: z.enum(["breakfast", "lunch", "dinner"]),
  price: z.coerce.number().min(1),
  photo: z.string().url().optional().default(""),
  date: z.coerce.date().optional(),
  available: z.boolean().optional().default(true),
  cutOffHoursBefore: z.coerce.number().min(0).max(72).optional().default(12),
  maxSkipsPerMonth: z.coerce.number().int().min(0).max(31).optional().default(4),
  createdBy: z.enum(["manual", "voice"]).optional().default("manual"),
});

const updateMenuItemSchema = createMenuItemSchema.partial();

export { createMenuItemSchema, updateMenuItemSchema };
