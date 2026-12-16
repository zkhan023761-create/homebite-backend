import { z } from "@rheajs/core";

const zObjectId = z.string().regex(/^[0-9a-fA-F]{24}$/, "must be a valid 24-character ObjectId");

const idParamSchema = z.object({ id: zObjectId });

export { zObjectId, idParamSchema };
