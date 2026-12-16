import { Router, sendSuccess, validate } from "@rheajs/core";
import { requireAuth, requireRole } from "../../middleware/auth.middleware.js";
import { idParamSchema } from "../../utils/objectId.js";
import {
  adminExecutePayoutSchema,
  adminPayoutDecisionSchema,
  adminProviderDetailsDecisionSchema,
  adminRefundSchema,
  createOrderSchema,
  providerPaymentDetailsSchema,
  releasePayoutSchema,
  requestPayoutSchema,
  verifyPaymentSchema,
} from "./payment.schema.js";
import {
  createOrder,
  decidePayout,
  executePayout,
  getAdminMoneyLedger,
  getMyPaymentDetails,
  getProviderEarnings,
  getReceipt,
  handleRazorpayWebhook,
  listAdminPayouts,
  listAdminProviderDetails,
  listAllAdminTransactions,
  listMyTransactions,
  refundTransaction,
  releasePayoutToPayee,
  requestProviderPayout,
  reviewProviderDetails,
  upsertMyPaymentDetails,
  verifyPayment,
} from "./payment.service.js";

const paymentRouter = Router();

// Customer Checkout & Webhooks
paymentRouter.post(
  "/order",
  requireAuth,
  requireRole("tenant", "owner"),
  validate({ body: createOrderSchema }),
  async (req, res) => {
    sendSuccess(res, await createOrder(req.user.id, req.body), "Razorpay order created", 201);
  },
);

paymentRouter.post(
  "/verify",
  requireAuth,
  requireRole("tenant", "owner"),
  validate({ body: verifyPaymentSchema }),
  async (req, res) => {
    sendSuccess(res, await verifyPayment(req.user.id, req.body), "Payment verified");
  },
);

paymentRouter.post("/webhook", async (req, res) => {
  const sig = req.headers["x-razorpay-signature"];
  const rawBody = req.rawBody || req.body;
  sendSuccess(res, await handleRazorpayWebhook(rawBody, sig), "Webhook processed");
});

// Provider Payment Details & Earnings (Cook / Owner)
paymentRouter.get(
  "/provider/details",
  requireAuth,
  requireRole("cook", "owner"),
  async (req, res) => {
    sendSuccess(res, await getMyPaymentDetails(req.user.id));
  },
);

paymentRouter.put(
  "/provider/details",
  requireAuth,
  requireRole("cook", "owner"),
  validate({ body: providerPaymentDetailsSchema }),
  async (req, res) => {
    sendSuccess(res, await upsertMyPaymentDetails(req.user.id, req.body), "Payment details submitted");
  },
);

paymentRouter.get(
  "/provider/earnings",
  requireAuth,
  requireRole("cook", "owner"),
  async (req, res) => {
    sendSuccess(res, await getProviderEarnings(req.user.id, req.query));
  },
);

paymentRouter.post(
  "/provider/payouts",
  requireAuth,
  requireRole("cook", "owner"),
  validate({ body: requestPayoutSchema }),
  async (req, res) => {
    sendSuccess(res, await requestProviderPayout(req.user.id, req.body), "Payout request submitted", 201);
  },
);

// Shared My Transactions & Receipts
paymentRouter.get("/mine", requireAuth, async (req, res) => {
  sendSuccess(res, await listMyTransactions(req.user.id, req.query));
});

// Admin Payment, Refund, Provider Details & Payout Management
paymentRouter.get("/admin/all", requireAuth, requireRole("admin"), async (req, res) => {
  sendSuccess(res, await listAllAdminTransactions(req.query));
});

paymentRouter.get("/admin/money-ledger", requireAuth, requireRole("admin"), async (req, res) => {
  sendSuccess(res, await getAdminMoneyLedger(req.query));
});

paymentRouter.post(
  "/admin/:id/refund",
  requireAuth,
  requireRole("admin"),
  validate({ params: idParamSchema, body: adminRefundSchema }),
  async (req, res) => {
    sendSuccess(res, await refundTransaction(req.user.id, req.params.id, req.body), "Refund processed");
  },
);

paymentRouter.get("/admin/provider-details", requireAuth, requireRole("admin"), async (req, res) => {
  sendSuccess(res, await listAdminProviderDetails(req.query));
});

paymentRouter.patch(
  "/admin/provider-details/:id",
  requireAuth,
  requireRole("admin"),
  validate({ params: idParamSchema, body: adminProviderDetailsDecisionSchema }),
  async (req, res) => {
    sendSuccess(res, await reviewProviderDetails(req.user.id, req.params.id, req.body), "Provider details updated");
  },
);

paymentRouter.get("/admin/payouts", requireAuth, requireRole("admin"), async (req, res) => {
  sendSuccess(res, await listAdminPayouts(req.query));
});

paymentRouter.patch(
  "/admin/payouts/:id/decision",
  requireAuth,
  requireRole("admin"),
  validate({ params: idParamSchema, body: adminPayoutDecisionSchema }),
  async (req, res) => {
    sendSuccess(res, await decidePayout(req.user.id, req.params.id, req.body), "Payout decision recorded");
  },
);

paymentRouter.patch(
  "/admin/payouts/:id/execute",
  requireAuth,
  requireRole("admin"),
  validate({ params: idParamSchema, body: adminExecutePayoutSchema }),
  async (req, res) => {
    sendSuccess(res, await executePayout(req.user.id, req.params.id, req.body), "Payout execution updated");
  },
);

paymentRouter.patch(
  "/admin/:id/payout",
  requireAuth,
  requireRole("admin"),
  validate({ params: idParamSchema, body: releasePayoutSchema }),
  async (req, res) => {
    sendSuccess(res, await releasePayoutToPayee(req.params.id, req.body), "Payout released to payee");
  },
);

paymentRouter.get("/:id/receipt", requireAuth, validate({ params: idParamSchema }), async (req, res) => {
  sendSuccess(res, await getReceipt(req.params.id, req.user));
});

export { paymentRouter };
