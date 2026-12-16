import { Router, sendSuccess, validate } from "@rheajs/core";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { idParamSchema } from "../../utils/objectId.js";
import {
  adminModReviewSchema,
  adminReportUpdateSchema,
  adminReviewSchema,
  adminUserUpdateSchema,
} from "./admin.schema.js";
import {
  getAdminStats,
  getSubmissionById,
  listAllEnquiries,
  listAuditLogs,
  listEmailLogs,
  listPending,
  listReports,
  listReviews,
  listUsers,
  moderateReview,
  reviewSubmission,
  updateReport,
  updateUserBlocked,
} from "./admin.service.js";

const adminRouter = Router();

adminRouter.use(requireAuth, requireRole("admin"));

adminRouter.get("/pending", async (req, res) => {
  sendSuccess(res, await listPending(req.query));
});

adminRouter.get("/review/:id", validate({ params: idParamSchema }), async (req, res) => {
  sendSuccess(res, await getSubmissionById(req.params.id));
});

adminRouter.patch(
  "/review/:id",
  validate({ params: idParamSchema, body: adminReviewSchema }),
  async (req, res) => {
    sendSuccess(res, await reviewSubmission(req.params.id, req.body, req.user.id), "Review status updated");
  },
);

adminRouter.get("/reports", async (req, res) => {
  sendSuccess(res, await listReports(req.query));
});

adminRouter.patch(
  "/reports/:id",
  validate({ params: idParamSchema, body: adminReportUpdateSchema }),
  async (req, res) => {
    sendSuccess(res, await updateReport(req.params.id, req.body), "Report updated");
  },
);

adminRouter.get("/users", async (req, res) => {
  sendSuccess(res, await listUsers(req.query));
});

adminRouter.patch(
  "/users/:id",
  validate({ params: idParamSchema, body: adminUserUpdateSchema }),
  async (req, res) => {
    sendSuccess(res, await updateUserBlocked(req.params.id, req.body.blocked), "User status updated");
  },
);

adminRouter.get("/reviews", async (req, res) => {
  sendSuccess(res, await listReviews(req.query));
});

adminRouter.patch(
  "/reviews/:id",
  validate({ params: idParamSchema, body: adminModReviewSchema }),
  async (req, res) => {
    sendSuccess(res, await moderateReview(req.params.id, req.body), "Review status updated");
  },
);

adminRouter.get("/stats", async (_req, res) => {
  sendSuccess(res, await getAdminStats());
});

adminRouter.get("/enquiries", async (req, res) => {
  sendSuccess(res, await listAllEnquiries(req.query));
});

adminRouter.get("/email-logs", async (req, res) => {
  sendSuccess(res, await listEmailLogs(req.query));
});

adminRouter.get("/audit-logs", async (req, res) => {
  sendSuccess(res, await listAuditLogs(req.query));
});

export { adminRouter };
