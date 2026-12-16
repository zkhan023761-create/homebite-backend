import crypto from "node:crypto";
import bcrypt from "bcrypt";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import { connectDatabase, disconnectDatabase } from "../../src/config/database.js";
import { ensureAdminUser, ensureUserStore } from "../../src/modules/auth/auth.repository.js";
import { buildApp } from "../../src/app.js";
import {
  AuditLog,
  EmailLog,
  PayoutRequest,
  PGListing,
  Transaction,
  User,
} from "../../src/models/index.js";

let mongo;
let app;

const ADMIN_EMAIL = "admin-verify@homebite.test";
const ADMIN_PASS = "AdminPass123!";
const WEBHOOK_SECRET = "test_razorpay_webhook_secret_12345";

async function registerUser(overrides = {}) {
  const email = overrides.email || `user_${Date.now()}_${Math.random().toString(36).slice(2)}@test.com`;
  const res = await request(app.express)
    .post("/api/auth/register")
    .send({
      name: overrides.name || "Test User",
      email,
      password: overrides.password || "StrongPass123!",
      role: overrides.role || "tenant",
      phone: overrides.phone || "9876543210",
      city: overrides.city || "Pune",
    });
  expect(res.status).toBe(201);
  return { token: res.body.data.accessToken, user: res.body.data.user, email };
}

async function loginAdmin() {
  const res = await request(app.express)
    .post("/api/auth/login")
    .send({ email: ADMIN_EMAIL, password: ADMIN_PASS });
  expect(res.status).toBe(200);
  return res.body.data.accessToken;
}

describe("Complete Payment, Verification & Admin Management System", () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    process.env.JWT_SECRET = process.env.JWT_SECRET || "test_jwt_secret_at_least_32_characters_long_1234";
    process.env.ADMIN_EMAIL = ADMIN_EMAIL;
    process.env.ADMIN_PASSWORD = ADMIN_PASS;
    process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;

    const { env } = await import("../../src/config/env.js");
    env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;

    await connectDatabase(undefined, mongo.getUri());
    await ensureUserStore();
    const adminHash = await bcrypt.hash(ADMIN_PASS, 4);
    await User.create({
      name: "Admin",
      email: ADMIN_EMAIL,
      passwordHash: adminHash,
      role: "admin",
      city: "Pune",
    });
    app = await buildApp().ready();
  }, 60000);

  afterAll(async () => {
    await disconnectDatabase();
    if (mongo) await mongo.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({ role: { $ne: "admin" } }),
      PGListing.deleteMany({}),
      Transaction.deleteMany({}),
      PayoutRequest.deleteMany({}),
      EmailLog.deleteMany({}),
      AuditLog.deleteMany({}),
    ]);
  });

  it("Test 1: Cook payment details verification, payout request, admin approval, and separate execution", async () => {
    const cook = await registerUser({ role: "cook", name: "Sunita Cook" });
    const tenant = await registerUser({ role: "tenant", name: "Riya Tenant" });
    const adminToken = await loginAdmin();

    // Cook cannot request payout while details are missing
    const blockedPayout = await request(app.express)
      .post("/api/payments/provider/payouts")
      .set("Authorization", `Bearer ${cook.token}`)
      .send({});
    expect(blockedPayout.status).toBe(400);

    // Invalid UPI rejected
    const badUpi = await request(app.express)
      .put("/api/payments/provider/details")
      .set("Authorization", `Bearer ${cook.token}`)
      .send({ upiId: "invalid-upi", registeredMobile: "9876543210" });
    expect(badUpi.status).toBe(422);

    // Valid UPI & mobile submitted
    const submitDetails = await request(app.express)
      .put("/api/payments/provider/details")
      .set("Authorization", `Bearer ${cook.token}`)
      .send({ upiId: "sunita@okaxis", registeredMobile: "9876543210" });
    expect(submitDetails.status).toBe(200);
    expect(submitDetails.body.data.status).toBe("details_submitted");

    // Admin verifies cook payment details
    const verifyDetails = await request(app.express)
      .patch(`/api/payments/admin/provider-details/${cook.user.id}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "verified", adminNotes: "UPI checked" });
    expect(verifyDetails.status).toBe(200);
    expect(verifyDetails.body.data.paymentDetails.status).toBe("verified");

    // Seed a paid meal transaction held in escrow for this cook
    await Transaction.create({
      receiptNumber: "HB-TEST-1001",
      targetType: "meal_order",
      description: "Monthly Dabba",
      payer: tenant.user.id,
      payee: cook.user.id,
      payeeRole: "cook",
      amount: 3200,
      razorpayOrderId: "order_test_1001",
      razorpayPaymentId: "pay_test_1001",
      status: "paid",
      payoutStatus: "held_by_admin",
      paidAt: new Date(),
      simulated: true,
    });

    // Cook checks earnings & requests payout
    const earningsRes = await request(app.express)
      .get("/api/payments/provider/earnings")
      .set("Authorization", `Bearer ${cook.token}`);
    expect(earningsRes.status).toBe(200);
    expect(earningsRes.body.data.summary.availableBalance).toBe(3200);

    const payoutReqRes = await request(app.express)
      .post("/api/payments/provider/payouts")
      .set("Authorization", `Bearer ${cook.token}`)
      .send({});
    expect(payoutReqRes.status).toBe(201);
    const payoutId = payoutReqRes.body.data.id;
    expect(payoutReqRes.body.data.status).toBe("pending_approval");

    // Admin approves payout (does NOT mark paid automatically!)
    const approveRes = await request(app.express)
      .patch(`/api/payments/admin/payouts/${payoutId}/decision`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ decision: "approved", adminNotes: "Eligible for transfer" });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.status).toBe("approved");

    // Admin executes payout with UTR
    const execRes = await request(app.express)
      .patch(`/api/payments/admin/payouts/${payoutId}/execute`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "paid", payoutReference: "UTR99887766" });
    expect(execRes.status).toBe(200);
    expect(execRes.body.data.status).toBe("paid");
    expect(execRes.body.data.payoutReference).toBe("UTR99887766");

    // Test 5 security: duplicate payout execution blocked
    const dupExec = await request(app.express)
      .patch(`/api/payments/admin/payouts/${payoutId}/execute`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ status: "paid", payoutReference: "UTR-DUP" });
    expect(dupExec.status).toBe(409);

    const logs = await EmailLog.find({ to: cook.email }).lean();
    expect(logs.length).toBeGreaterThanOrEqual(2);
  });

  it("Test 2: Homeowner property verification, private documents, rejection/resubmission, and public visibility", async () => {
    const owner = await registerUser({ role: "owner", name: "Deshmukh Owner" });
    const tenant = await registerUser({ role: "tenant", name: "Ananya Tenant" });
    const adminToken = await loginAdmin();

    const listingPayload = {
      title: "Sunlit Kothrud PG",
      category: "standard",
      rent: 5500,
      deposit: 10000,
      area: "Kothrud",
      city: "Pune",
      address: "Lane 4, Paud Road",
      pincode: "411038",
      totalRooms: 6,
      availableRooms: 2,
      totalBeds: 12,
      availableBeds: 4,
      description: "Clean rooms near MIT",
      roomType: "pg",
      photos: ["https://img.test/1.jpg", "https://img.test/2.jpg", "https://img.test/3.jpg", "https://img.test/4.jpg", "https://img.test/5.jpg"],
      documentDetails: [
        { docType: "aadhaar_pan", title: "Owner Aadhaar", referenceNumber: "XXXX-1234", issuedBy: "UIDAI", fileUrl: "https://private.test/id.pdf" },
        { docType: "electricity_bill", title: "MSEB Bill", referenceNumber: "MSEB-999", issuedBy: "MSEDCL", fileUrl: "https://private.test/bill.pdf" },
      ],
    };

    const createRes = await request(app.express)
      .post("/api/pgs")
      .set("Authorization", `Bearer ${owner.token}`)
      .send(listingPayload);
    expect(createRes.status).toBe(201);
    const pgId = createRes.body.data.id;

    // Pending listing must NOT appear publicly
    const pubBefore = await request(app.express).get("/api/pgs");
    expect(pubBefore.body.data.items.length).toBe(0);

    // Admin requests resubmission
    const reqDocs = await request(app.express)
      .patch(`/api/admin/review/${pgId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ targetType: "listing", status: "resubmission_required", reason: "Please upload clear MSEB bill" });
    expect(reqDocs.status).toBe(200);
    expect(reqDocs.body.data.verificationStatus).toBe("resubmission_required");

    // Owner resubmits
    const resubmit = await request(app.express)
      .patch(`/api/pgs/${pgId}`)
      .set("Authorization", `Bearer ${owner.token}`)
      .send({ verificationStatus: "submitted" });
    expect(resubmit.status).toBe(200);
    expect(resubmit.body.data.verificationStatus).toBe("submitted");

    // Admin approves
    const approve = await request(app.express)
      .patch(`/api/admin/review/${pgId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ targetType: "listing", status: "approved", notes: "Verified all docs" });
    expect(approve.status).toBe(200);
    expect(approve.body.data.status).toBe("approved");

    // Public search now returns listing WITHOUT private documents!
    const pubAfter = await request(app.express).get("/api/pgs");
    expect(pubAfter.body.data.items.length).toBe(1);
    expect(pubAfter.body.data.items[0].documentDetails).toBeUndefined();
    expect(pubAfter.body.data.items[0].documents).toBeUndefined();

    // Tenant viewing PG detail does NOT see private documents
    const detailAsTenant = await request(app.express)
      .get(`/api/pgs/${pgId}`)
      .set("Authorization", `Bearer ${tenant.token}`);
    expect(detailAsTenant.status).toBe(200);
    expect(detailAsTenant.body.data.documentDetails).toBeUndefined();
  });

  it("Test 3, 4 & 5: Razorpay subscription, webhooks, duplicate webhook protection, refunds, pagination & RBAC", async () => {
    const tenant = await registerUser({ role: "tenant", name: "Karan Tenant" });
    const adminToken = await loginAdmin();

    // Unauthorized admin endpoint blocked
    const unauthAdmin = await request(app.express)
      .get("/api/admin/email-logs")
      .set("Authorization", `Bearer ${tenant.token}`);
    expect(unauthAdmin.status).toBe(403);

    // Create subscription order
    const orderRes = await request(app.express)
      .post("/api/payments/order")
      .set("Authorization", `Bearer ${tenant.token}`)
      .send({ targetType: "subscription" });
    expect(orderRes.status).toBe(201);
    const { transaction, orderId } = orderRes.body.data;

    // Invalid webhook signature rejected
    const webhookBody = JSON.stringify({
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_wh_1", order_id: orderId } } },
    });
    const badWebhook = await request(app.express)
      .post("/api/payments/webhook")
      .set("x-razorpay-signature", "invalid_sig")
      .set("Content-Type", "application/json")
      .send(webhookBody);
    expect(badWebhook.status).toBe(400);

    // Valid webhook activates payment
    const validSig = crypto.createHmac("sha256", WEBHOOK_SECRET).update(webhookBody).digest("hex");
    const goodWebhook = await request(app.express)
      .post("/api/payments/webhook")
      .set("x-razorpay-signature", validSig)
      .set("Content-Type", "application/json")
      .send(webhookBody);
    expect(goodWebhook.status).toBe(200);

    // Duplicate webhook is idempotently ignored
    const dupWebhook = await request(app.express)
      .post("/api/payments/webhook")
      .set("x-razorpay-signature", validSig)
      .set("Content-Type", "application/json")
      .send(webhookBody);
    expect(dupWebhook.status).toBe(200);
    expect(dupWebhook.body.data.duplicate).toBe(true);

    // Duplicate subscription order blocked while active
    const dupOrder = await request(app.express)
      .post("/api/payments/order")
      .set("Authorization", `Bearer ${tenant.token}`)
      .send({ targetType: "subscription" });
    expect(dupOrder.status).toBe(409);

    // Admin refunds subscription
    const refundRes = await request(app.express)
      .post(`/api/payments/admin/${transaction.id}/refund`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ reason: "Customer requested cancellation" });
    expect(refundRes.status).toBe(200);
    expect(refundRes.body.data.status).toBe("refunded");

    // Pagination check on admin audit logs & email logs
    const auditRes = await request(app.express)
      .get("/api/admin/audit-logs?page=1&limit=5")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.data.pagination.total).toBeGreaterThanOrEqual(1);

    const emailRes = await request(app.express)
      .get("/api/admin/email-logs?page=1&limit=5")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(emailRes.status).toBe(200);
    expect(emailRes.body.data.pagination.total).toBeGreaterThanOrEqual(1);
  });
});
