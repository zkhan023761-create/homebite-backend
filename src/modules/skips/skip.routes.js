import { Router, sendSuccess, validate } from "@rheajs/core";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { idParamSchema } from "../../utils/objectId.js";
import { createSkipSchema } from "./skip.schema.js";
import { createSkip, getCookTodaySkips, listMySkips, undoSkip } from "./skip.service.js";

const skipRouter = Router();

skipRouter.post("/", requireAuth, requireRole("tenant"), validate({ body: createSkipSchema }), async (req, res) => {
  sendSuccess(res, await createSkip(req.user.id, req.body), "Meal skipped", 201);
});

skipRouter.delete("/:id", requireAuth, requireRole("tenant"), validate({ params: idParamSchema }), async (req, res) => {
  sendSuccess(res, await undoSkip(req.params.id, req.user.id), "Skip undone");
});

skipRouter.get("/mine", requireAuth, requireRole("tenant"), async (req, res) => {
  sendSuccess(res, await listMySkips(req.user.id));
});

skipRouter.get("/cook/today", requireAuth, requireRole("cook"), async (req, res) => {
  sendSuccess(res, await getCookTodaySkips(req.user.id));
});

export { skipRouter };
