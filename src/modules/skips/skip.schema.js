import { z } from "@rheajs/core";
import { zObjectId } from "../../utils/objectId.js";

const createSkipSchema = z.object({
  requestId: zObjectId,
  date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"),
  mealType: z.enum(["breakfast", "lunch", "dinner"]),
});

export { createSkipSchema };
