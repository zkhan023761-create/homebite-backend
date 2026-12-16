import { Router, sendSuccess, validate } from "@rheajs/core";
import { maybeAuth, requireAuth, requireOwnership, requireRole } from "../../middleware/auth.middleware.js";
import { PGListing } from "../../models/index.js";
import { idParamSchema } from "../../utils/objectId.js";
import { createPGSchema, listPGsQuerySchema, updatePGSchema, updatePGStatusSchema } from "./pg.schema.js";
import { createPG, getPGById, listMyPGs, listPublicPGs, updatePG, updatePGStatus } from "./pg.service.js";

const pgRouter = Router();

const loadPG = (id) => PGListing.findById(id);

pgRouter.get("/", maybeAuth, validate({ query: listPGsQuerySchema }), async (req, res) => {
  sendSuccess(res, await listPublicPGs(req.query));
});

pgRouter.get("/mine", requireAuth, requireRole("owner"), async (req, res) => {
  sendSuccess(res, await listMyPGs(req.user.id, req.query));
});

pgRouter.get("/:id", maybeAuth, validate({ params: idParamSchema }), async (req, res) => {
  sendSuccess(res, await getPGById(req.params.id, req.user));
});

pgRouter.post("/", requireAuth, requireRole("owner"), validate({ body: createPGSchema }), async (req, res) => {
  sendSuccess(res, await createPG(req.user.id, req.body), "PG listing created and pending admin review", 201);
});

pgRouter.patch(
  "/:id",
  requireAuth,
  requireRole("owner"),
  validate({ params: idParamSchema, body: updatePGSchema }),
  requireOwnership(loadPG, "owner", "PG listing"),
  async (req, res) => {
    sendSuccess(res, await updatePG(req.resource, req.body), "PG listing updated");
  },
);

pgRouter.patch(
  "/:id/status",
  requireAuth,
  requireRole("owner"),
  validate({ params: idParamSchema, body: updatePGStatusSchema }),
  requireOwnership(loadPG, "owner", "PG listing"),
  async (req, res) => {
    sendSuccess(res, await updatePGStatus(req.resource, req.body.status), "PG status updated");
  },
);

export { pgRouter };
