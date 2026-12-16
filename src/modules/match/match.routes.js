import { Router, sendSuccess, validate } from "@rheajs/core";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { matchSchema } from "./match.schema.js";
import { runSmartMatch } from "./match.service.js";

const matchRouter = Router();

matchRouter.post("/", requireAuth, requireRole("tenant"), validate({ body: matchSchema }), async (req, res) => {
  sendSuccess(res, await runSmartMatch(req.body));
});

export { matchRouter };
