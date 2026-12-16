import { Router, sendSuccess, validate } from "@rheajs/core";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { idParamSchema } from "../../utils/objectId.js";
import { createPlatformReviewSchema, createReportSchema, createReviewSchema } from "./social.schema.js";
import { createPlatformReview, createReport, createReview, listNotifications, listPublicReviews, markNotificationRead } from "./social.service.js";

const reviewRouter = Router();
reviewRouter.get("/", async (req, res) => {
  sendSuccess(res, await listPublicReviews(req.query));
});
reviewRouter.post("/", requireAuth, requireRole("tenant"), validate({ body: createReviewSchema }), async (req, res) => {
  sendSuccess(res, await createReview(req.user.id, req.body), "Review submitted", 201);
});
reviewRouter.post("/platform", requireAuth, requireRole("tenant", "owner", "cook"), validate({ body: createPlatformReviewSchema }), async (req, res) => {
  sendSuccess(res, await createPlatformReview(req.user.id, req.body), "Review submitted", 201);
});

const reportRouter = Router();
reportRouter.post("/", requireAuth, validate({ body: createReportSchema }), async (req, res) => {
  sendSuccess(res, await createReport(req.user.id, req.body), "Report submitted", 201);
});

const notificationRouter = Router();
notificationRouter.use(requireAuth);
notificationRouter.get("/", async (req, res) => {
  sendSuccess(res, await listNotifications(req.user.id, req.query));
});
notificationRouter.patch("/:id/read", validate({ params: idParamSchema }), async (req, res) => {
  sendSuccess(res, await markNotificationRead(req.params.id, req.user.id), "Notification marked read");
});

export { reviewRouter, reportRouter, notificationRouter };
