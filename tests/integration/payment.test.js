import bcrypt from "bcrypt";
import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { connectDatabase, disconnectDatabase } from "../../src/config/database.js";
import { ensureUserStore } from "../../src/modules/auth/auth.repository.js";
import { User } from "../../src/models/index.js";

let mongod;
let app;
const password = "HomeBiteTest@2026";

async function registerAndLogin(role, email) {
  const res = await request(app.express)
    .post("/api/auth/register")
    .send({
      name: `${role} user`,
      email,
      phone: "+919876543210",
      password,
      role,
      city: "Pune",
    });
  expect(res.status).toBe(201);
  return { token: res.body.data.accessToken, user: res.body.data.user };
}

describe("Razorpay Transactions, Receipts & Admin Payouts", () => {
  let adminToken;
  let cook;
  let tenant;
  let otherTenant;
  let mealRequestId;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDatabase(undefined, mongod.getUri());
    await ensureUserStore();
    app = await buildApp().ready();

    const adminHash = await bcrypt.hash(password, 4);
    await User.create({
      name: "Admin",
      email: "admin-pay@homebite.in",
      passwordHash: adminHash,
      role: "admin",
      city: "Pune",
    });
    const adminLogin = await request(app.express)
      .post("/api/auth/login")
      .send({ email: "admin-pay@homebite.in", password });
    adminToken = adminLogin.body.data.accessToken;

    cook = await registerAndLogin("cook", "cook-pay@homebite.in");
    tenant = await registerAndLogin("tenant", "tenant-pay@homebite.in");
    otherTenant = await registerAndLogin("tenant", "other-pay@homebite.in");

    const profRes = await request(app.express)
      .post("/api/cooks/profile")
      .set("Authorization", `Bearer ${cook.token}`)
      .send({
        kitchenName: "Pay Kitchen",
        cuisine: ["Home"],
        areaServed: ["Kothrud"],
        vegType: "veg",
      });
    const cookId = profRes.body.data.id;
    await request(app.express)
      .patch(`/api/admin/review/${cookId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ type: "cook", status: "approved" });

    const menuRes = await request(app.express)
      .post("/api/menu")
      .set("Authorization", `Bearer ${cook.token}`)
      .send({ mealType: "lunch", items: ["Dal", "Rice"], price: 120 });
    const menuId = menuRes.body.data.id;

    const reqRes = await request(app.express)
      .post("/api/meal-requests")
      .set("Authorization", `Bearer ${tenant.token}`)
      .send({ cook: cookId, menuItem: menuId });
    mealRequestId = reqRes.body.data.id;
  }, 30000);

  afterAll(async () => {
    await disconnectDatabase();
    if (mongod) await mongod.stop();
  });

  it("creates Razorpay order, verifies payment into Admin escrow, serves receipt, and releases payout to cook", async () => {
    const orderRes = await request(app.express)
      .post("/api/payments/order")
      .set("Authorization", `Bearer ${tenant.token}`)
      .send({ targetType: "meal_order", targetId: mealRequestId });
    expect(orderRes.status).toBe(201);
    expect(orderRes.body.data.transaction.baseAmount).toBe(120);
    expect(orderRes.body.data.transaction.platformFee).toBe(5);
    expect(orderRes.body.data.transaction.amount).toBe(125);
    expect(orderRes.body.data.transaction.payoutStatus).toBe("held_by_admin");

    const txId = orderRes.body.data.transaction.id;
    const orderId = orderRes.body.data.orderId;

    const verifyRes = await request(app.express)
      .post("/api/payments/verify")
      .set("Authorization", `Bearer ${tenant.token}`)
      .send({ transactionId: txId, razorpayOrderId: orderId, razorpayPaymentId: "pay_test_123" });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.status).toBe("paid");
    expect(verifyRes.body.data.payoutStatus).toBe("held_by_admin");

    // Tenant and Cook can view receipt; unrelated user is denied
    const tenantReceipt = await request(app.express)
      .get(`/api/payments/${txId}/receipt`)
      .set("Authorization", `Bearer ${tenant.token}`);
    expect(tenantReceipt.status).toBe(200);
    expect(tenantReceipt.body.data.receiptNumber).toMatch(/^HB-/);

    const cookReceipt = await request(app.express)
      .get(`/api/payments/${txId}/receipt`)
      .set("Authorization", `Bearer ${cook.token}`);
    expect(cookReceipt.status).toBe(200);

    const otherDenied = await request(app.express)
      .get(`/api/payments/${txId}/receipt`)
      .set("Authorization", `Bearer ${otherTenant.token}`);
    expect(otherDenied.status).toBe(403);

    // Admin sees transaction and releases payout to cook
    const adminList = await request(app.express)
      .get("/api/payments/admin/all")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(adminList.status).toBe(200);
    expect(adminList.body.data.summary.heldByAdmin).toBe(120);

    const releaseRes = await request(app.express)
      .patch(`/api/payments/admin/${txId}/payout`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ payoutReference: "NEFT-9988" });
    expect(releaseRes.status).toBe(200);
    expect(releaseRes.body.data.payoutStatus).toBe("released_to_payee");
    expect(releaseRes.body.data.payoutReference).toBe("NEFT-9988");

    // Admin Money Ledger includes Cook's ₹120 earned, ₹5 food fee, start date, and monthly breakdown
    const ledgerRes = await request(app.express)
      .get("/api/payments/admin/money-ledger?page=1&limit=10")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(ledgerRes.status).toBe(200);
    expect(ledgerRes.body.data.summary.foodFees5).toBe(5);
    expect(ledgerRes.body.data.summary.cookEarnings).toBe(120);
    expect(ledgerRes.body.data.byMonth.length).toBeGreaterThanOrEqual(1);
    expect(ledgerRes.body.data.providers.items[0].totalEarned).toBe(120);
    expect(ledgerRes.body.data.providers.items[0].startedAt).toBeTruthy();
  });
});
