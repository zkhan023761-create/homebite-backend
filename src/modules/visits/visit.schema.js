import { z } from "@rheajs/core";
import { zObjectId } from "../../utils/objectId.js";

const createVisitSchema = z.object({
  enquiry: zObjectId,
  slot: z.coerce.date(),
});

const updateVisitSchema = z.object({
  status: z.enum(["confirmed", "cancelled"]),
});

export { createVisitSchema, updateVisitSchema };
