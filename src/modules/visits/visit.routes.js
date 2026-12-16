import { Router, sendSuccess, validate } from "@rheajs/core";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { idParamSchema } from "../../utils/objectId.js";
import { createVisitSchema, updateVisitSchema } from "./visit.schema.js";
import { proposeVisit, respondToVisit } from "./visit.service.js";

const visitRouter = Router();

visitRouter.use(requireAuth);

visitRouter.post("/", requireRole("tenant"), validate({ body: createVisitSchema }), async (req, res) => {
  sendSuccess(res, await proposeVisit(req.user.id, req.body), "Visit slot proposed", 201);
});

visitRouter.patch(
  "/:id",
  requireRole("owner"),
  validate({ params: idParamSchema, body: updateVisitSchema }),
  async (req, res) => {
    sendSuccess(res, await respondToVisit(req.params.id, req.user.id, req.body.status), "Visit slot updated");
  },
);

export { visitRouter };
