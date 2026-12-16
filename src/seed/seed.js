import bcrypt from "bcrypt";
import { env } from "../config/env.js";
import { connectDatabase, disconnectDatabase } from "../config/database.js";
import {
  CookProfile,
  Enquiry,
  MealPlan,
  MealRequest,
  MenuItem,
  PGListing,
  Review,
  User,
} from "../models/index.js";

const DEMO_PASSWORD = "HomeBiteDemo@2026";

async function seed() {
  await connectDatabase(console);

  // Clean previous sample records so seed is idempotent.
  await Promise.all([
    User.deleteMany({ sample: true }),
    PGListing.deleteMany({ sample: true }),
    CookProfile.deleteMany({ sample: true }),
    MenuItem.deleteMany({ sample: true }),
    MealPlan.deleteMany({ sample: true }),
    Enquiry.deleteMany({ sample: true }),
    MealRequest.deleteMany({ sample: true }),
    Review.deleteMany({ sample: true }),
  ]);

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const adminPasswordHash = env.ADMIN_PASSWORD ? await bcrypt.hash(env.ADMIN_PASSWORD, 10) : null;

  const demoAccounts = [
    ...(env.ADMIN_EMAIL && adminPasswordHash
      ? [
          {
            name: "Admin HomeBite",
            email: env.ADMIN_EMAIL,
            phone: "+919800000001",
            role: "admin",
            city: "Pune",
            passwordHash: adminPasswordHash,
          },
        ]
      : []),
    {
      name: "Rajesh Kulkarni (Owner)",
      email: "owner1@homebite.in",
      phone: "+919800000002",
      role: "owner",
      city: "Pune",
    },
    {
      name: "Sunita Deshmukh (Owner)",
      email: "owner2@homebite.in",
      phone: "+919800000003",
      role: "owner",
      city: "Pune",
    },
    {
      name: "Annapurna Joshi (Cook)",
      email: "cook1@homebite.in",
      phone: "+919800000004",
      role: "cook",
      city: "Pune",
    },
    {
      name: "Mahadev Patil (Cook)",
      email: "cook2@homebite.in",
      phone: "+919800000005",
      role: "cook",
      city: "Pune",
    },
    {
      name: "Aarav Sharma (Tenant)",
      email: "tenant1@homebite.in",
      phone: "+919800000006",
      role: "tenant",
      city: "Pune",
      budget: 9000,
      foodPreference: "veg",
      workOrStudyPlace: "MIT-WPU Kothrud",
    },
    {
      name: "Priya Nair (Tenant)",
      email: "tenant2@homebite.in",
      phone: "+919800000007",
      role: "tenant",
      city: "Pune",
      budget: 14000,
      foodPreference: "nonveg",
      workOrStudyPlace: "Hinjewadi IT Park",
    },
  ];

  const createdUsers = await User.insertMany(
    demoAccounts.map((u) => ({ passwordHash, ...u, sample: true })),
  );

  const byEmail = Object.fromEntries(createdUsers.map((u) => [u.email, u]));
  const owners = [byEmail["owner1@homebite.in"], byEmail["owner2@homebite.in"]];
  const tenants = [byEmail["tenant1@homebite.in"], byEmail["tenant2@homebite.in"]];

  // Create 24 PG listings across Budget (2000-3500), Standard (4000-7000), Premium (8000-15000+)
  const areas = ["Kothrud", "Karve Nagar", "Viman Nagar", "Wakad", "Baner", "Hinjewadi", "Shivajinagar"];
  const roomTypes = ["single", "shared", "pg", "flat"];
  const pgSpecs = [
    // 8 Budget (2000-3500)
    ...Array.from({ length: 8 }, (_, i) => ({
      category: "budget",
      rent: 2200 + i * 180,
      deposit: 4000,
      roomType: i % 2 === 0 ? "shared" : "pg",
      ac: false,
      attachedBathroom: i % 3 === 0,
      wifi: true,
      furnished: true,
      laundry: false,
      food: i % 2 === 0,
      security: true,
    })),
    // 9 Standard (4000-7000)
    ...Array.from({ length: 9 }, (_, i) => ({
      category: "standard",
      rent: 4200 + i * 350,
      deposit: 8000,
      roomType: roomTypes[i % roomTypes.length],
      ac: i % 2 === 0,
      attachedBathroom: true,
      wifi: true,
      furnished: true,
      laundry: i % 2 === 1,
      food: i % 3 === 0,
      security: true,
    })),
    // 7 Premium (8000-15000+)
    ...Array.from({ length: 7 }, (_, i) => ({
      category: "premium",
      rent: 8500 + i * 1200,
      deposit: 18000,
      roomType: i % 2 === 0 ? "single" : "flat",
      ac: true,
      attachedBathroom: true,
      wifi: true,
      furnished: true,
      laundry: true,
      food: true,
      security: true,
    })),
  ];

  const pgDocs = pgSpecs.map((spec, idx) => {
    const area = areas[idx % areas.length];
    const isPending = idx >= 22; // 22 approved, 2 pending for admin review demo
    return {
      owner: owners[idx % owners.length]._id,
      title: `${spec.category[0].toUpperCase() + spec.category.slice(1)} Stay ${idx + 1} - ${area}`,
      category: spec.category,
      rent: spec.rent,
      deposit: spec.deposit,
      area,
      city: "Pune",
      location: { lat: 18.5074 + idx * 0.004, lng: 73.8077 + idx * 0.004 },
      distanceToCollege: Number((0.5 + (idx % 6) * 0.6).toFixed(1)),
      roomType: spec.roomType,
      facilities: {
        ac: spec.ac,
        attachedBathroom: spec.attachedBathroom,
        wifi: spec.wifi,
        furnished: spec.furnished,
        laundry: spec.laundry,
        food: spec.food,
        security: spec.security,
      },
      genderSpecific: idx % 3 === 0 ? "male" : idx % 3 === 1 ? "female" : "any",
      rules: ["No smoking indoors", "Visitors allowed till 9 PM"],
      photos: [
        "/images/rooms-budget.jpg",
        "/images/rooms-standard.jpg",
        "/images/rooms-premium.jpg",
        "/images/rooms-campus.jpg",
        "/images/hero.jpg",
      ],
      documents: {
        idProof: "/images/auth-brand.jpg",
        ownershipProof: "/images/rooms-standard.jpg",
        utilityBill: "/images/rooms-budget.jpg",
        propertyTaxOrNoc: "/images/rooms-premium.jpg",
      },
      documentDetails: [
        {
          docType: "owner_id",
          title: "Owner Aadhaar & PAN Verification",
          referenceNumber: `HB-ID-${202600 + idx}`,
          issuedBy: "UIDAI / Income Tax Dept",
          fileUrl: "/images/auth-brand.jpg",
          notes: "Sample owner identity document",
        },
        {
          docType: "ownership_deed",
          title: "Property Ownership / Index-II",
          referenceNumber: `PUN-DEED-${1100 + idx}`,
          issuedBy: "Pune Sub-Registrar Office",
          fileUrl: "/images/rooms-standard.jpg",
          notes: "Sample registered ownership proof",
        },
        {
          docType: "utility_bill",
          title: "MSEDCL Electricity Bill",
          referenceNumber: `ELEC-${4400 + idx}`,
          issuedBy: "MSEDCL Pune",
          fileUrl: "/images/rooms-budget.jpg",
          notes: "Sample address & utility verification",
        },
      ],
      availability: true,
      status: isPending ? "pending" : "approved",
      verification: {
        photosSubmitted: true,
        listingReviewed: !isPending,
        ownerIdentityChecked: !isPending,
        authorisationChecked: !isPending,
        simulated: true,
      },
      sample: true,
    };
  });

  const createdPGs = await PGListing.insertMany(pgDocs);

  // Create 9 cooks (2 demo cook accounts + 7 additional sample cook users)
  const extraCookUsers = await User.insertMany(
    Array.from({ length: 7 }, (_, i) => ({
      name: `Home Cook ${i + 3}`,
      email: `cook${i + 3}@homebite.in`,
      phone: `+91980000010${i}`,
      passwordHash,
      role: "cook",
      city: "Pune",
      sample: true,
    })),
  );

  const allCookUsers = [byEmail["cook1@homebite.in"], byEmail["cook2@homebite.in"], ...extraCookUsers];
  const cookProfiles = await CookProfile.insertMany(
    allCookUsers.map((u, idx) => ({
      user: u._id,
      kitchenName: `${u.name.split(" ")[0]}'s Ghar Ka Dabba`,
      cuisine: idx % 2 === 0 ? ["Maharashtrian", "North Indian"] : ["South Indian", "Gujarati"],
      areaServed: [areas[idx % areas.length], areas[(idx + 1) % areas.length]],
      city: "Pune",
      vegType: idx % 3 === 0 ? "veg" : idx % 3 === 1 ? "both" : "jain",
      photos: [`https://res.cloudinary.com/demo/image/upload/sample_cook_${(idx % 4) + 1}.jpg`],
      deliveryOrPickup: "both",
      deliveryRadius: 4,
      timeSlots: ["08:00-09:30", "12:30-14:00", "20:00-21:30"],
      languages: ["Hindi", "Marathi", "English"],
      avgRating: Number((4.1 + (idx % 5) * 0.2).toFixed(1)),
      reviewCount: idx < 2 ? 1 : 0,
      status: idx === 8 ? "pending" : "approved",
      verification: {
        identityChecked: idx !== 8,
        registrationChecked: idx !== 8,
        simulated: true,
      },
      sample: true,
    })),
  );

  // Create MenuItems and MealPlans for every cook
  const menuDocs = [];
  const planDocs = [];
  for (let i = 0; i < cookProfiles.length; i++) {
    const cook = cookProfiles[i];
    menuDocs.push(
      {
        cook: cook._id,
        items: ["Dal Tadka", "Jeera Rice", "3 Chapati", "Aloo Gobhi"],
        mealType: "lunch",
        price: 85 + (i % 4) * 10,
        available: true,
        createdBy: "manual",
        sample: true,
      },
      {
        cook: cook._id,
        items: ["Paneer Bhurji", "3 Phulka", "Salad"],
        mealType: "dinner",
        price: 95 + (i % 4) * 10,
        available: true,
        createdBy: "manual",
        sample: true,
      },
    );
    planDocs.push(
      {
        cook: cook._id,
        type: "monthly",
        mealsPerDay: 2,
        price: 4200 + i * 200,
        sample: true,
      },
      {
        cook: cook._id,
        type: "weekly",
        mealsPerDay: 2,
        price: 1150 + i * 50,
        sample: true,
      },
    );
  }
  const createdMenus = await MenuItem.insertMany(menuDocs);
  await MealPlan.insertMany(planDocs);

  // Create sample accepted enquiry, completed meal request, and reviews
  const acceptedEnquiry = await Enquiry.create({
    tenant: tenants[0]._id,
    listing: createdPGs[0]._id,
    owner: createdPGs[0].owner,
    message: "Interested in visiting this weekend.",
    status: "accepted",
    sample: true,
  });

  const completedMealReq = await MealRequest.create({
    tenant: tenants[0]._id,
    cook: cookProfiles[0]._id,
    menuItem: createdMenus[0]._id,
    status: "completed",
    notes: "Less spicy please",
    sample: true,
  });

  await Review.insertMany([
    {
      author: tenants[0]._id,
      targetType: "listing",
      targetId: createdPGs[0]._id,
      rating: 5,
      comment: "Clean room, responsive owner, close to college.",
      sample: true,
    },
    {
      author: tenants[0]._id,
      targetType: "cook",
      targetId: cookProfiles[0]._id,
      rating: 5,
      comment: "Feels just like home food, punctual dabba delivery.",
      sample: true,
    },
  ]);

  console.log("\n=== HomeBite Seed Complete ===");
  console.log(`Seeded ${createdUsers.length + extraCookUsers.length} users, ${createdPGs.length} PG listings, ${cookProfiles.length} cooks.`);
  console.log("\nDemo Logins (password for all: " + DEMO_PASSWORD + "):");
  for (const acc of demoAccounts) {
    console.log(`  [${acc.role.padEnd(6)}] ${acc.email}`);
  }
  console.log("\nSample accepted enquiry ID:", acceptedEnquiry._id.toString());
  console.log("Sample completed meal request ID:", completedMealReq._id.toString());

  await disconnectDatabase();
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
