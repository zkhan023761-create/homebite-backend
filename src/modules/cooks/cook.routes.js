import { Router, sendSuccess, validate } from "@rheajs/core";
import { maybeAuth, requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { idParamSchema } from "../../utils/objectId.js";
import { cookProfileSchema, listCooksQuerySchema } from "./cook.schema.js";
import { getCookById, getCookEarnings, getMyCookProfile, listPublicCooks, upsertCookProfile } from "./cook.service.js";

const cookRouter = Router();

cookRouter.get("/", maybeAuth, validate({ query: listCooksQuerySchema }), async (req, res) => {
  sendSuccess(res, await listPublicCooks(req.query));
});

cookRouter.get("/me", requireAuth, requireRole("cook"), async (req, res) => {
  sendSuccess(res, await getMyCookProfile(req.user.id));
});

cookRouter.get("/:id", maybeAuth, validate({ params: idParamSchema }), async (req, res) => {
  sendSuccess(res, await getCookById(req.params.id, req.user));
});

cookRouter.post("/profile", requireAuth, requireRole("cook"), validate({ body: cookProfileSchema }), async (req, res) => {
  sendSuccess(res, await upsertCookProfile(req.user.id, req.body), "Cook profile saved", 201);
});

const cookAccountRouter = Router();
cookAccountRouter.get("/earnings", requireAuth, requireRole("cook"), async (req, res) => {
  sendSuccess(res, await getCookEarnings(req.user.id));
});

export { cookRouter, cookAccountRouter };
