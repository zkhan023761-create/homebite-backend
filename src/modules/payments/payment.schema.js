import { z } from "@rheajs/core";
import { zObjectId } from "../../utils/objectId.js";

const UPI_REGEX = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z]{2,32}$/;
const IN_MOBILE_REGEX = /^[6-9]\d{9}$/;

const createOrderSchema = z.object({
  targetType: z.enum(["pg_booking", "meal_order", "subscription", "listing_fee"]),
  targetId: zObjectId.optional().nullable(),
  amount: z.coerce.number().min(1).optional(),
});

const verifyPaymentSchema = z.object({
  transactionId: zObjectId,
  razorpayOrderId: z.string().trim().min(1),
  razorpayPaymentId: z.string().trim().min(1),
  razorpaySignature: z.string().trim().optional().default(""),
});

const releasePayoutSchema = z.object({
  payoutReference: z.string().trim().max(120).optional().default(""),
});

const providerPaymentDetailsSchema = z.object({
  upiId: z
    .string()
    .trim()
    .regex(UPI_REGEX, "Enter a valid UPI ID (e.g. name@okaxis or 9876543210@ybl)"),
  registeredMobile: z
    .string()
    .trim()
    .transform((v) => v.replace(/^\+91/, "").replace(/\s+/g, ""))
    .refine((v) => IN_MOBILE_REGEX.test(v), "Enter a valid 10-digit Indian mobile number"),
});

const adminProviderDetailsDecisionSchema = z.object({
  status: z.enum(["under_verification", "verified", "rejected", "update_required"]),
  rejectionReason: z.string().trim().max(500).optional().default(""),
  adminNotes: z.string().trim().max(500).optional().default(""),
});

const requestPayoutSchema = z.object({
  amount: z.coerce.number().min(1).optional(),
});

const adminPayoutDecisionSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  reason: z.string().trim().max(500).optional().default(""),
  adminNotes: z.string().trim().max(500).optional().default(""),
});

const adminExecutePayoutSchema = z.object({
  status: z.enum(["processing", "paid", "failed"]),
  payoutReference: z.string().trim().max(120).optional().default(""),
  failureReason: z.string().trim().max(500).optional().default(""),
});

const adminRefundSchema = z.object({
  amount: z.coerce.number().min(1).optional(),
  reason: z.string().trim().max(300).optional().default("Refunded by admin"),
});

export {
  createOrderSchema,
  verifyPaymentSchema,
  releasePayoutSchema,
  providerPaymentDetailsSchema,
  adminProviderDetailsDecisionSchema,
  requestPayoutSchema,
  adminPayoutDecisionSchema,
  adminExecutePayoutSchema,
  adminRefundSchema,
};
