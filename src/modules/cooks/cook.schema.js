import { z } from "@rheajs/core";

const listCooksQuerySchema = z.object({
  area: z.string().trim().optional(),
  city: z.string().trim().optional(),
  vegType: z.enum(["veg", "nonveg", "jain", "both"]).optional(),
  price: z.coerce.number().min(0).optional(),
  rating: z.coerce.number().min(0).max(5).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(12),
});

const cookProfileSchema = z.object({
  kitchenName: z.string().trim().min(2).max(140),
  cuisine: z.array(z.string().trim().max(60)).max(15).default([]),
  areaServed: z.array(z.string().trim().max(100)).min(1).max(20),
  city: z.string().trim().max(100).optional().default(""),
  vegType: z.enum(["veg", "nonveg", "jain", "both"]).default("veg"),
  photos: z.array(z.string().url()).max(10).optional().default([]),
  deliveryOrPickup: z.enum(["delivery", "pickup", "both"]).default("both"),
  deliveryRadius: z.coerce.number().min(0).max(50).default(3),
  timeSlots: z.array(z.string().trim().max(60)).max(10).optional().default([]),
  languages: z.array(z.string().trim().max(40)).max(10).optional().default([]),
});

export { listCooksQuerySchema, cookProfileSchema };
