import { z } from "@rheajs/core";
import { zObjectId } from "../../utils/objectId.js";

const createReviewSchema = z.object({
  targetType: z.enum(["listing", "cook"]),
  targetId: zObjectId,
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).optional().default(""),
});

const createPlatformReviewSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().min(5, "Please write at least 5 characters").max(1000),
});

const createReportSchema = z.object({
  targetType: z.enum(["listing", "cook", "user", "help"]),
  targetId: zObjectId.optional().nullable(),
  reason: z.string().trim().min(5).max(1000),
});

export { createReviewSchema, createPlatformReviewSchema, createReportSchema };
