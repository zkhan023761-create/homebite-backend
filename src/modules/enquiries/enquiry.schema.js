import { z } from "@rheajs/core";
import { zObjectId } from "../../utils/objectId.js";

const createEnquirySchema = z.object({
  listing: zObjectId,
  message: z.string().trim().min(2).max(1000),
});

const updateEnquirySchema = z.object({
  status: z.enum(["accepted", "rejected"]),
});

const createMessageSchema = z.object({
  text: z.string().trim().min(1).max(2000),
});

export { createEnquirySchema, updateEnquirySchema, createMessageSchema };
