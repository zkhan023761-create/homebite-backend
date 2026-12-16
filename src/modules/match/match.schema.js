import { z } from "@rheajs/core";

const matchSchema = z.object({
  city: z.string().trim().min(1).max(100),
  area: z.string().trim().max(100).optional().default(""),
  monthlyBudget: z.coerce.number().min(1000),
  roomPreference: z.enum(["single", "shared", "pg", "flat"]).optional(),
  foodPreference: z.enum(["veg", "nonveg", "jain"]).optional().default("veg"),
  workOrStudyPlace: z.string().trim().max(200).optional().default(""),
  mealsPerDay: z.coerce.number().int().min(1).max(4).optional().default(2),
  note: z.string().trim().max(500).optional().default(""),
});

export { matchSchema };
