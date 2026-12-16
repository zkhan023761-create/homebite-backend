import bcrypt from "bcrypt";
import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app.js";
import { connectDatabase, disconnectDatabase } from "../../src/config/database.js";
import { ensureUserStore } from "../../src/modules/auth/auth.repository.js";
import { Skip, User } from "../../src/models/index.js";

let mongod;
let app;
const password = "HomeBiteTest@2026";

async function registerAndLogin(role, email, extra = {}) {
  const res = await request(app.express)
    .post("/api/auth/register")
    .send({
      name: `${role} user`,
      email,
      phone: "+919876543210",
      password,
      role,
      city: "Pune",
      ...extra,
    });
  expect(res.status).toBe(201);
  return { token: res.body.data.accessToken, user: res.body.data.user };
}

async function loginUser(email) {
  const res = await request(app.express).post("/api/auth/login").send({ email, password });
  expect(res.status).toBe(200);
  return res.body.data.accessToken;
}

describe("Skip a Meal Day API", () => {
  let adminToken;
  let cookA;
  let cookB;
  let tenantA;
  let tenantB;
  let cookAProfileId;
  let cookBProfileId;
  let lunchMenuId;
  let acceptedRequestId;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDatabase(undefined, mongod.getUri());
    await ensureUserStore();
    await Skip.init();
    app = await buildApp().ready();

    const adminHash = await bcrypt.hash(password, 4);
    await User.create({
      name: "Admin",
      email: "admin-skip@homebite.in",
      passwordHash: adminHash,
      role: "admin",
      city: "Pune",
    });
    const adminLogin = await request(app.express)
      .post("/api/auth/login")
      .send({ email: "admin-skip@homebite.in", password });
    adminToken = adminLogin.body.data.accessToken;

    cookA = await registerAndLogin("cook", "cookA-skip@homebite.in");
    cookB = await registerAndLogin("cook", "cookB-skip@homebite.in");
    tenantA = await registerAndLogin("tenant", "tenantA-skip@homebite.in");
    tenantB = await registerAndLogin("tenant", "tenantB-skip@homebite.in");

    // Create and approve Cook A (lunch at 13:00)
    const profARes = await request(app.express)
      .post("/api/cooks/profile")
      .set("Authorization", `Bearer ${cookA.token}`)
      .send({
        kitchenName: "Cook A Kitchen",
        cuisine: ["Home"],
        areaServed: ["Kothrud"],
        vegType: "veg",
        timeSlots: ["08:00-09:30", "13:00-14:30", "20:00-21:30"],
      });
    cookAProfileId = profARes.body.data.id;
    await request(app.express)
      .patch(`/api/admin/review/${cookAProfileId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ type: "cook", status: "approved" });

    // Create and approve Cook B
    const profBRes = await request(app.express)
      .post("/api/cooks/profile")
      .set("Authorization", `Bearer ${cookB.token}`)
      .send({
        kitchenName: "Cook B Kitchen",
        cuisine: ["Home"],
        areaServed: ["Baner"],
        vegType: "veg",
        timeSlots: ["08:00-09:30", "13:00-14:30", "20:00-21:30"],
      });
    cookBProfileId = profBRes.body.data.id;
    await request(app.express)
      .patch(`/api/admin/review/${cookBProfileId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ type: "cook", status: "approved" });

    // Cook A creates Lunch menu (price 80, cutOffHoursBefore 12, maxSkipsPerMonth 2 for testing limit)
    const menuRes = await request(app.express)
      .post("/api/menu")
      .set("Authorization", `Bearer ${cookA.token}`)
      .send({
        mealType: "lunch",
        items: ["Dal", "Rice", "Roti"],
        price: 80,
        cutOffHoursBefore: 12,
        maxSkipsPerMonth: 2,
      });
    expect(menuRes.status).toBe(201);
    lunchMenuId = menuRes.body.data.id;

    // Tenant A subscribes & Cook A accepts (Scenario 12: existing subscription flow)
    const reqRes = await request(app.express)
      .post("/api/meal-requests")
      .set("Authorization", `Bearer ${tenantA.token}`)
      .send({ cook: cookAProfileId, menuItem: lunchMenuId });
    expect(reqRes.status).toBe(201);
    acceptedRequestId = reqRes.body.data.id;

    const accRes = await request(app.express)
      .patch(`/api/meal-requests/${acceptedRequestId}`)
      .set("Authorization", `Bearer ${cookA.token}`)
      .send({ status: "accepted" });
    expect(accRes.status).toBe(200);
    expect(accRes.body.data.status).toBe("accepted");
  }, 30000);

  afterAll(async () => {
    await disconnectDatabase();
    if (mongod) await mongod.stop();
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("1. Skip before cut-off succeeds and 11. Credit is calculated correctly", async () => {
    // Lunch is 2027-05-10 13:00 -> cut-off is 2027-05-10 01:00. Set now to 2027-05-09 20:00.
    vi.setSystemTime(new Date(2027, 4, 9, 20, 0, 0));
    const tokA = await loginUser("tenantA-skip@homebite.in");

    const res = await request(app.express)
      .post("/api/skips")
      .set("Authorization", `Bearer ${tokA}`)
      .send({ requestId: acceptedRequestId, date: "2027-05-10", mealType: "lunch" });

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe("active");
    expect(res.body.data.creditAmount).toBe(80);

    const mine = await request(app.express)
      .get("/api/skips/mine")
      .set("Authorization", `Bearer ${tokA}`);
    expect(mine.status).toBe(200);
    expect(mine.body.data.activeCredits).toBe(80);
  });

  it("7. Duplicate active skip is rejected", async () => {
    vi.setSystemTime(new Date(2027, 4, 9, 20, 0, 0));
    const tokA = await loginUser("tenantA-skip@homebite.in");
    const dup = await request(app.express)
      .post("/api/skips")
      .set("Authorization", `Bearer ${tokA}`)
      .send({ requestId: acceptedRequestId, date: "2027-05-10", mealType: "lunch" });
    expect(dup.status).toBe(409);
  });

  it("2. Skip after cut-off and 3. Skip at cut-off are rejected", async () => {
    // At exact cut-off: 2027-05-11 01:00:00 (lunch 13:00 - 12h)
    vi.setSystemTime(new Date(2027, 4, 11, 1, 0, 0));
    const tokA1 = await loginUser("tenantA-skip@homebite.in");
    const atCutOff = await request(app.express)
      .post("/api/skips")
      .set("Authorization", `Bearer ${tokA1}`)
      .send({ requestId: acceptedRequestId, date: "2027-05-11", mealType: "lunch" });
    expect(atCutOff.status).toBe(400);

    // After cut-off: 2027-05-11 02:00:00
    vi.setSystemTime(new Date(2027, 4, 11, 2, 0, 0));
    const tokA2 = await loginUser("tenantA-skip@homebite.in");
    const afterCutOff = await request(app.express)
      .post("/api/skips")
      .set("Authorization", `Bearer ${tokA2}`)
      .send({ requestId: acceptedRequestId, date: "2027-05-11", mealType: "lunch" });
    expect(afterCutOff.status).toBe(400);
  });

  it("5. Undo before cut-off, 10. Cancelled skip does not count towards limit, and 4. Monthly limit enforced", async () => {
    vi.setSystemTime(new Date(2027, 4, 9, 21, 0, 0));
    const tokA = await loginUser("tenantA-skip@homebite.in");

    // Skip 2027-05-12 (2nd active skip in 2027-05; limit is 2)
    const skip2 = await request(app.express)
      .post("/api/skips")
      .set("Authorization", `Bearer ${tokA}`)
      .send({ requestId: acceptedRequestId, date: "2027-05-12", mealType: "lunch" });
    expect(skip2.status).toBe(201);

    // 3rd skip in 2027-05 must be rejected (monthly limit 2 reached)
    const skip3 = await request(app.express)
      .post("/api/skips")
      .set("Authorization", `Bearer ${tokA}`)
      .send({ requestId: acceptedRequestId, date: "2027-05-13", mealType: "lunch" });
    expect(skip3.status).toBe(400);

    // Undo skip2 before cut-off
    const undo = await request(app.express)
      .delete(`/api/skips/${skip2.body.data.id}`)
      .set("Authorization", `Bearer ${tokA}`);
    expect(undo.status).toBe(200);
    expect(undo.body.data.status).toBe("cancelled");

    // Cancelled skip no longer counts towards limit -> skipping 2027-05-13 now succeeds!
    const skip3Retry = await request(app.express)
      .post("/api/skips")
      .set("Authorization", `Bearer ${tokA}`)
      .send({ requestId: acceptedRequestId, date: "2027-05-13", mealType: "lunch" });
    expect(skip3Retry.status).toBe(201);

    // Credit is now 2 * 80 = 160 (cancelled skip excluded)
    const mine = await request(app.express)
      .get("/api/skips/mine")
      .set("Authorization", `Bearer ${tokA}`);
    expect(mine.body.data.activeCredits).toBe(160);
    expect(mine.body.data.monthlySkipsUsed).toBe(2);
    expect(mine.body.data.remainingSkips).toBe(0);
  });

  it("6. Undo after cut-off is rejected", async () => {
    // 2027-05-10 lunch cut-off was 2027-05-10 01:00; set time to 2027-05-10 09:00
    vi.setSystemTime(new Date(2027, 4, 10, 9, 0, 0));
    const tokA = await loginUser("tenantA-skip@homebite.in");
    const mine = await request(app.express)
      .get("/api/skips/mine")
      .set("Authorization", `Bearer ${tokA}`);
    const may10 = mine.body.data.skips.find((s) => s.date === "2027-05-10" && s.status === "active");
    expect(may10).toBeTruthy();

    const undoLate = await request(app.express)
      .delete(`/api/skips/${may10.id}`)
      .set("Authorization", `Bearer ${tokA}`);
    expect(undoLate.status).toBe(400);
  });

  it("8. Tenant skipping another tenant's subscription is rejected", async () => {
    vi.setSystemTime(new Date(2027, 4, 9, 20, 0, 0));
    const tokB = await loginUser("tenantB-skip@homebite.in");
    const res = await request(app.express)
      .post("/api/skips")
      .set("Authorization", `Bearer ${tokB}`)
      .send({ requestId: acceptedRequestId, date: "2027-05-15", mealType: "lunch" });
    expect(res.status).toBe(403);
  });

  it("9. Cook sees only their own skips (and Cook B does not see Cook A's skips)", async () => {
    vi.setSystemTime(new Date(2027, 4, 10, 8, 0, 0));
    const tokCookA = await loginUser("cookA-skip@homebite.in");
    const tokCookB = await loginUser("cookB-skip@homebite.in");
    const tokTenantA = await loginUser("tenantA-skip@homebite.in");

    const cookARes = await request(app.express)
      .get("/api/skips/cook/today")
      .set("Authorization", `Bearer ${tokCookA}`);
    expect(cookARes.status).toBe(200);
    expect(cookARes.body.data.today.totalSkipped).toBe(1);
    expect(cookARes.body.data.today.breakdown.lunch.skipped).toBe(1);

    const cookBRes = await request(app.express)
      .get("/api/skips/cook/today")
      .set("Authorization", `Bearer ${tokCookB}`);
    expect(cookBRes.status).toBe(200);
    expect(cookBRes.body.data.today.totalSkipped).toBe(0);

    const tenantDenied = await request(app.express)
      .get("/api/skips/cook/today")
      .set("Authorization", `Bearer ${tokTenantA}`);
    expect(tenantDenied.status).toBe(403);
  });
});
