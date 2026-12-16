import bcrypt from "bcrypt";
import { AppError } from "@rheajs/core";
import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app.js";
import { connectDatabase, disconnectDatabase } from "../../src/config/database.js";
import { ensureUserStore } from "../../src/modules/auth/auth.repository.js";
import { User } from "../../src/models/index.js";
import { aiService } from "../../src/services/ai.service.js";
import { cloudinaryService } from "../../src/services/cloudinary.service.js";
import { speechService } from "../../src/services/speech.service.js";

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
  return {
    token: res.body.data.accessToken,
    user: res.body.data.user,
  };
}

describe("HomeBite API end-to-end", () => {
  let adminToken;
  let ownerA;
  let ownerB;
  let cookUser;
  let tenantA;
  let tenantB;
  let approvedListingId;
  let cookProfileId;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDatabase(undefined, mongod.getUri());
    await ensureUserStore();

    app = await buildApp().ready();

    // Seed an admin directly (public registration blocks admin self-signup)
    const adminHash = await bcrypt.hash(password, 10);
    await User.create({
      name: "Admin",
      email: "admin@test.in",
      phone: "+919900000000",
      passwordHash: adminHash,
      role: "admin",
      city: "Pune",
    });

    const adminLogin = await request(app.express)
      .post("/api/auth/login")
      .send({ email: "admin@test.in", password });
    expect(adminLogin.status).toBe(200);
    adminToken = adminLogin.body.data.accessToken;

    ownerA = await registerAndLogin("owner", "ownera@test.in");
    ownerB = await registerAndLogin("owner", "ownerb@test.in");
    cookUser = await registerAndLogin("cook", "cook@test.in");
    tenantA = await registerAndLogin("tenant", "tenanta@test.in");
    tenantB = await registerAndLogin("tenant", "tenantb@test.in");
  }, 60_000);

  afterAll(async () => {
    await disconnectDatabase();
    if (mongod) await mongod.stop();
  });

  it("authenticates /api/auth/me and enforces role denial for tenant on owner/admin routes", async () => {
    const me = await request(app.express).get("/api/auth/me").set("Authorization", `Bearer ${tenantA.token}`);
    expect(me.status).toBe(200);
    expect(me.body.data.email).toBe("tenanta@test.in");
    expect(me.body.data.role).toBe("tenant");

    const ownerRoute = await request(app.express)
      .post("/api/pgs")
      .set("Authorization", `Bearer ${tenantA.token}`)
      .send({
        title: "Unauthorized PG",
        category: "budget",
        rent: 3000,
        area: "Kothrud",
        city: "Pune",
        roomType: "shared",
      });
    expect(ownerRoute.status).toBe(403);

    const adminRoute = await request(app.express)
      .get("/api/admin/pending")
      .set("Authorization", `Bearer ${tenantA.token}`);
    expect(adminRoute.status).toBe(403);
  });

  it("creates PG listings, enforces 5+ photos & docs, ownership denial, and hides pending listings from public search", async () => {
    const tooFewPhotos = await request(app.express)
      .post("/api/pgs")
      .set("Authorization", `Bearer ${ownerA.token}`)
      .send({
        title: "Incomplete PG",
        category: "budget",
        rent: 3000,
        area: "Kothrud",
        city: "Pune",
        roomType: "shared",
        photos: ["https://res.cloudinary.com/demo/image/upload/pg1.jpg"],
        documentDetails: [
          {
            docType: "owner_id",
            title: "Aadhaar Card",
            referenceNumber: "ID-9988",
            fileUrl: "https://res.cloudinary.com/demo/image/upload/id1.jpg",
          },
        ],
      });
    expect(tooFewPhotos.status).toBe(422);

    const samplePhotos = [
      "https://res.cloudinary.com/demo/image/upload/pg1.jpg",
      "https://res.cloudinary.com/demo/image/upload/pg2.jpg",
      "https://res.cloudinary.com/demo/image/upload/pg3.jpg",
      "https://res.cloudinary.com/demo/image/upload/pg4.jpg",
      "https://res.cloudinary.com/demo/image/upload/pg5.jpg",
    ];
    const sampleDocs = [
      {
        docType: "owner_id",
        title: "Owner Aadhaar / PAN",
        referenceNumber: "PAN-ABCDE1234F",
        issuedBy: "Govt of India",
        fileUrl: "https://res.cloudinary.com/demo/image/upload/id_proof.jpg",
        notes: "Primary owner identity",
      },
      {
        docType: "ownership_deed",
        title: "Registered Property Deed",
        referenceNumber: "DEED-PUN-2024-88",
        issuedBy: "Sub-Registrar Pune",
        fileUrl: "https://res.cloudinary.com/demo/image/upload/ownership_proof.jpg",
        notes: "Verified residential property",
      },
    ];

    const createA = await request(app.express)
      .post("/api/pgs")
      .set("Authorization", `Bearer ${ownerA.token}`)
      .send({
        title: "Cozy Kothrud PG",
        category: "standard",
        rent: 5500,
        deposit: 10000,
        area: "Kothrud",
        city: "Pune",
        distanceToCollege: 1.2,
        roomType: "shared",
        facilities: { ac: true, wifi: true, furnished: true, security: true },
        photos: samplePhotos,
        documentDetails: sampleDocs,
      });
    expect(createA.status).toBe(201);
    expect(createA.body.data.status).toBe("pending");
    approvedListingId = createA.body.data.id;

    const createB = await request(app.express)
      .post("/api/pgs")
      .set("Authorization", `Bearer ${ownerB.token}`)
      .send({
        title: "Wakad Budget Room",
        category: "budget",
        rent: 2800,
        area: "Wakad",
        city: "Pune",
        distanceToCollege: 4.5,
        roomType: "pg",
        facilities: { wifi: true },
        photos: samplePhotos,
        documentDetails: sampleDocs,
      });
    expect(createB.status).toBe(201);

    // Ownership denial: owner B tries to edit owner A's listing
    const hijack = await request(app.express)
      .patch(`/api/pgs/${approvedListingId}`)
      .set("Authorization", `Bearer ${ownerB.token}`)
      .send({ rent: 9999 });
    expect(hijack.status).toBe(403);

    // Pending listing must NOT appear in public search
    const beforeApprove = await request(app.express).get("/api/pgs?city=Pune");
    expect(beforeApprove.status).toBe(200);
    expect(beforeApprove.body.data.items).toHaveLength(0);

    // Admin approves owner A's listing with simulated verification flag
    const approve = await request(app.express)
      .patch(`/api/admin/review/${approvedListingId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ targetType: "listing", status: "approved", verification: { simulated: true } });
    expect(approve.status).toBe(200);
    expect(approve.body.data.status).toBe("approved");
    expect(approve.body.data.verification.simulated).toBe(true);
  });

  it("supports PG search filters and excludes pending listings", async () => {
    const matchFilter = await request(app.express).get(
      "/api/pgs?city=Pune&area=Kothrud&minRent=4000&maxRent=7000&category=standard&ac=true&wifi=true&maxDistance=2",
    );
    expect(matchFilter.status).toBe(200);
    expect(matchFilter.body.data.items).toHaveLength(1);
    expect(matchFilter.body.data.items[0].id).toBe(approvedListingId);
    // Owner phone/email must NOT appear on public PG search
    expect(matchFilter.body.data.items[0].owner.phone).toBeUndefined();
    expect(matchFilter.body.data.items[0].owner.email).toBeUndefined();

    const missFilter = await request(app.express).get("/api/pgs?city=Pune&maxRent=3000");
    expect(missFilter.status).toBe(200);
    expect(missFilter.body.data.items).toHaveLength(0);
  });

  it("hides phone and email until enquiry is accepted, reveals after, and gates chat", async () => {
    // Review before accepted enquiry must be denied
    const earlyReview = await request(app.express)
      .post("/api/reviews")
      .set("Authorization", `Bearer ${tenantA.token}`)
      .send({ targetType: "listing", targetId: approvedListingId, rating: 5, comment: "Nice" });
    expect(earlyReview.status).toBe(403);

    // Tenant sends enquiry
    const enqRes = await request(app.express)
      .post("/api/enquiries")
      .set("Authorization", `Bearer ${tenantA.token}`)
      .send({ listing: approvedListingId, message: "Hi, is a bed available from next month?" });
    expect(enqRes.status).toBe(201);
    const enquiryId = enqRes.body.data.id;
    expect(enqRes.body.data.owner.phone).toBeUndefined();
    expect(enqRes.body.data.owner.email).toBeUndefined();
    expect(enqRes.body.data.tenant.phone).toBeUndefined();
    expect(enqRes.body.data.tenant.email).toBeUndefined();

    // Chat before acceptance must be denied
    const earlyChat = await request(app.express)
      .post(`/api/enquiries/${enquiryId}/messages`)
      .set("Authorization", `Bearer ${tenantA.token}`)
      .send({ text: "Hello?" });
    expect(earlyChat.status).toBe(403);

    // Owner accepts enquiry -> contact details revealed
    const acceptRes = await request(app.express)
      .patch(`/api/enquiries/${enquiryId}`)
      .set("Authorization", `Bearer ${ownerA.token}`)
      .send({ status: "accepted" });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.data.status).toBe("accepted");
    expect(acceptRes.body.data.owner.phone).toBe("+919876543210");
    expect(acceptRes.body.data.owner.email).toBe("ownera@test.in");
    expect(acceptRes.body.data.tenant.phone).toBe("+919876543210");
    expect(acceptRes.body.data.tenant.email).toBe("tenanta@test.in");

    // Chat now works
    const msgRes = await request(app.express)
      .post(`/api/enquiries/${enquiryId}/messages`)
      .set("Authorization", `Bearer ${tenantA.token}`)
      .send({ text: "Thanks for accepting! Can I visit tomorrow?" });
    expect(msgRes.status).toBe(201);

    // Review now succeeds, and duplicate review returns 409
    const rev1 = await request(app.express)
      .post("/api/reviews")
      .set("Authorization", `Bearer ${tenantA.token}`)
      .send({ targetType: "listing", targetId: approvedListingId, rating: 5, comment: "Great PG!" });
    expect(rev1.status).toBe(201);

    const revDup = await request(app.express)
      .post("/api/reviews")
      .set("Authorization", `Bearer ${tenantA.token}`)
      .send({ targetType: "listing", targetId: approvedListingId, rating: 4, comment: "Again" });
    expect(revDup.status).toBe(409);

    // Tenant B (no accepted enquiry) still cannot review
    const revOther = await request(app.express)
      .post("/api/reviews")
      .set("Authorization", `Bearer ${tenantB.token}`)
      .send({ targetType: "listing", targetId: approvedListingId, rating: 5 });
    expect(revOther.status).toBe(403);
  });

  it("handles voice-to-food draft, confirm, and failure fallback with mocked speech & AI", async () => {
    const profileRes = await request(app.express)
      .post("/api/cooks/profile")
      .set("Authorization", `Bearer ${cookUser.token}`)
      .send({
        kitchenName: "Annapurna Dabba",
        cuisine: ["Maharashtrian"],
        areaServed: ["Kothrud"],
        city: "Pune",
        vegType: "veg",
      });
    expect(profileRes.status).toBe(201);
    cookProfileId = profileRes.body.data.id;

    await request(app.express)
      .patch(`/api/admin/review/${cookProfileId}`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ targetType: "cook", status: "approved" });

    // Mock speech and AI success
    const speechSpy = vi
      .spyOn(speechService, "transcribeAudio")
      .mockResolvedValueOnce("Aaj lunch mein dal, chawal, roti aur sabzi hai. 100 rupaye.");
    const aiSpy = vi.spyOn(aiService, "parseMenuFromTranscript").mockResolvedValueOnce({
      items: ["dal", "rice", "roti", "sabzi"],
      mealType: "lunch",
      price: 100,
    });

    const draftRes = await request(app.express)
      .post("/api/menu/voice")
      .set("Authorization", `Bearer ${cookUser.token}`)
      .attach("audio", Buffer.from("fake-audio-bytes"), { filename: "menu.webm", contentType: "audio/webm" });

    expect(draftRes.status).toBe(200);
    expect(draftRes.body.data.published).toBe(false);
    expect(draftRes.body.data.draft).toEqual({
      items: ["dal", "rice", "roti", "sabzi"],
      mealType: "lunch",
      price: 100,
      createdBy: "voice",
    });

    // Confirm and publish draft
    const confirmRes = await request(app.express)
      .post("/api/menu/voice/confirm")
      .set("Authorization", `Bearer ${cookUser.token}`)
      .send({
        items: ["dal", "rice", "roti", "sabzi"],
        mealType: "lunch",
        price: 100,
      });
    expect(confirmRes.status).toBe(201);
    expect(confirmRes.body.data.createdBy).toBe("voice");

    // Mock speech failure fallback
    speechSpy.mockRejectedValueOnce(
      new AppError(502, "SPEECH_FAILED", "Speech transcription failed. Please enter the menu manually.", {
        expose: true,
        details: { fallback: "manual" },
      }),
    );
    const failRes = await request(app.express)
      .post("/api/menu/voice")
      .set("Authorization", `Bearer ${cookUser.token}`)
      .attach("audio", Buffer.from("fake-audio-bytes"), { filename: "menu.webm", contentType: "audio/webm" });
    expect(failRes.status).toBe(502);
    expect(failRes.body.error.details.fallback).toBe("manual");

    speechSpy.mockRestore();
    aiSpy.mockRestore();
  });

  it("runs Smart Living Match with mocked AI and template fallback", async () => {
    const extractSpy = vi.spyOn(aiService, "extractMatchFilters").mockResolvedValueOnce({ area: "Kothrud" });
    const explainSpy = vi
      .spyOn(aiService, "explainMatchResults")
      .mockResolvedValueOnce(["Fits your Rs 15000 monthly budget near Kothrud with veg meals."]);

    const matchRes = await request(app.express)
      .post("/api/match")
      .set("Authorization", `Bearer ${tenantA.token}`)
      .send({
        city: "Pune",
        area: "Kothrud",
        monthlyBudget: 15000,
        foodPreference: "veg",
        mealsPerDay: 2,
        note: "Near Kothrud",
      });

    expect(matchRes.status).toBe(200);
    expect(matchRes.body.data.results.length).toBeGreaterThanOrEqual(1);
    const first = matchRes.body.data.results[0];
    // monthlyTotal = rent (5500) + 100 * 2 * 30 = 11500
    expect(first.estimatedMonthlyTotal).toBe(11500);
    expect(first.reason).toContain("Kothrud");
    expect(first.pg.owner.phone).toBeUndefined();

    extractSpy.mockRestore();
    explainSpy.mockRestore();
  });

  it("rejects wrong file types on image and audio uploads", async () => {
    const badImg = await request(app.express)
      .post("/api/upload")
      .set("Authorization", `Bearer ${ownerA.token}`)
      .attach("file", Buffer.from("not an image"), { filename: "evil.txt", contentType: "text/plain" });
    expect(badImg.status).toBe(400);

    const badAudio = await request(app.express)
      .post("/api/menu/voice")
      .set("Authorization", `Bearer ${cookUser.token}`)
      .attach("audio", Buffer.from("not audio"), { filename: "pic.png", contentType: "image/png" });
    expect(badAudio.status).toBe(400);

    const uploadSpy = vi
      .spyOn(cloudinaryService, "uploadImageBuffer")
      .mockResolvedValueOnce({ url: "https://res.cloudinary.com/demo/image/upload/ok.jpg", publicId: "ok" });
    const goodImg = await request(app.express)
      .post("/api/upload")
      .set("Authorization", `Bearer ${ownerA.token}`)
      .attach("file", Buffer.from("fake-jpg"), { filename: "room.jpg", contentType: "image/jpeg" });
    expect(goodImg.status).toBe(201);
    expect(goodImg.body.data.url).toContain("cloudinary.com");
    uploadSpy.mockRestore();
  });

  it("authenticates via POST /api/auth/google with verified Google token", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        sub: "google-uid-123",
        email: "googleuser@test.in",
        email_verified: "true",
        name: "Google Tenant",
      }),
    });

    const res = await request(app.express)
      .post("/api/auth/google")
      .send({ idToken: "mock-google-id-token-12345", role: "tenant" });

    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe("googleuser@test.in");
    expect(res.body.data.user.role).toBe("tenant");
    expect(res.body.data.accessToken).toBeTruthy();

    fetchSpy.mockRestore();
  });
});
