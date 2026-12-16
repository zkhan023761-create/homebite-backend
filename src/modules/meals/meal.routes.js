import { Router, sendSuccess, validate } from "@rheajs/core";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { idParamSchema } from "../../utils/objectId.js";
import { createMealPlanSchema, createMealRequestSchema, updateMealRequestSchema } from "./meal.schema.js";
import { createMealPlan, createMealRequest, listMyMealRequests, updateMealRequestStatus } from "./meal.service.js";

const mealPlanRouter = Router();
mealPlanRouter.post("/", requireAuth, requireRole("cook"), validate({ body: createMealPlanSchema }), async (req, res) => {
  sendSuccess(res, await createMealPlan(req.user.id, req.body), "Meal plan created", 201);
});

const mealRequestRouter = Router();
mealRequestRouter.get("/", requireAuth, requireRole("tenant", "cook"), async (req, res) => {
  sendSuccess(res, await listMyMealRequests(req.user, req.query));
});
mealRequestRouter.post(
  "/",
  requireAuth,
  requireRole("tenant"),
  validate({ body: createMealRequestSchema }),
  async (req, res) => {
    sendSuccess(res, await createMealRequest(req.user.id, req.body), "Meal request sent", 201);
  },
);

mealRequestRouter.patch(
  "/:id",
  requireAuth,
  requireRole("cook"),
  validate({ params: idParamSchema, body: updateMealRequestSchema }),
  async (req, res) => {
    sendSuccess(res, await updateMealRequestStatus(req.params.id, req.user.id, req.body.status), "Meal request updated");
  },
);

export { mealPlanRouter, mealRequestRouter };
