import { z } from "@rheajs/core";

const adminReviewSchema = z.object({
  targetType: z.enum(["listing", "cook"]).optional(),
  status: z.enum(["approved", "rejected", "under_review", "resubmission_required"]).optional(),
  approved: z.boolean().optional(),
  reason: z.string().trim().max(500).optional().default(""),
  notes: z.string().trim().max(500).optional().default(""),
  verification: z
    .object({
      photosSubmitted: z.boolean().optional(),
      listingReviewed: z.boolean().optional(),
      ownerIdentityChecked: z.boolean().optional(),
      authorisationChecked: z.boolean().optional(),
      identityChecked: z.boolean().optional(),
      registrationChecked: z.boolean().optional(),
      simulated: z.boolean().default(true),
    })
    .optional(),
});

const adminReportUpdateSchema = z.object({
  status: z.enum(["open", "actioned", "dismissed"]),
  resolutionNote: z.string().trim().max(500).optional().default(""),
});

const adminUserUpdateSchema = z.object({
  blocked: z.boolean(),
});

const adminModReviewSchema = z.object({
  status: z.enum(["approved", "rejected"]),
});

export { adminReviewSchema, adminReportUpdateSchema, adminUserUpdateSchema, adminModReviewSchema };
