import { CookProfile, MealPlan, MenuItem, PGListing } from "../../models/index.js";
import { aiService } from "../../services/ai.service.js";
import { calculateMonthlyTotal } from "../../utils/budget.js";
import { sanitizeCook } from "../cooks/cook.service.js";
import { sanitizeListing } from "../pgs/pg.service.js";

function scoreCombination(pg, cook, mealPricePerMeal, input) {
  let score = 0;
  const estimatedMonthlyTotal = calculateMonthlyTotal({
    rent: pg.rent,
    mealPrice: mealPricePerMeal,
    mealsPerDay: input.mealsPerDay ?? 2,
    days: 30,
  });

  // Budget fit (up to 45 pts)
  if (estimatedMonthlyTotal <= input.monthlyBudget) {
    const headroomRatio = (input.monthlyBudget - estimatedMonthlyTotal) / Math.max(input.monthlyBudget, 1);
    score += 35 + Math.min(10, Math.round(headroomRatio * 20));
  } else {
    const overRatio = (estimatedMonthlyTotal - input.monthlyBudget) / Math.max(input.monthlyBudget, 1);
    score += Math.max(0, Math.round(25 - overRatio * 50));
  }

  // Distance to college/workplace (up to 20 pts)
  const dist = pg.distanceToCollege ?? 5;
  score += Math.max(0, Math.round(20 - dist * 3));

  // Facilities (up to 20 pts)
  const f = pg.facilities ?? {};
  const facilityCount = ["wifi", "furnished", "attachedBathroom", "security", "laundry", "ac", "food"].filter(
    (k) => f[k],
  ).length;
  score += Math.min(20, facilityCount * 3);

  // Food preference & cook rating (up to 15 pts)
  if (cook) {
    if (cook.vegType === input.foodPreference || cook.vegType === "both") score += 10;
    score += Math.min(5, Math.round(cook.avgRating ?? 0));
  }

  return { score, estimatedMonthlyTotal };
}

async function runSmartMatch(input) {
  const aiFilters = input.note ? await aiService.extractMatchFilters(input.note) : {};

  const area = input.area || aiFilters.area || "";
  const maxRent = aiFilters.maxRent ? Math.min(aiFilters.maxRent, input.monthlyBudget) : input.monthlyBudget;
  const roomType = input.roomPreference || aiFilters.roomType;
  const foodPreference = input.foodPreference || aiFilters.foodPreference || "veg";

  const pgFilter = {
    status: "approved",
    availability: true,
    city: new RegExp(input.city, "i"),
    rent: { $lte: maxRent },
  };
  if (area) pgFilter.area = new RegExp(area, "i");
  if (roomType) pgFilter.roomType = roomType;

  let pgs = await PGListing.find(pgFilter).populate("owner", "name role city").limit(20).lean();
  if (pgs.length === 0 && area) {
    // Broaden to city-wide if specific area had no approved listings within rent.
    delete pgFilter.area;
    pgs = await PGListing.find(pgFilter).populate("owner", "name role city").limit(20).lean();
  }

  const cookFilter = { status: "approved", city: new RegExp(input.city, "i") };
  if (foodPreference === "veg" || foodPreference === "jain") {
    cookFilter.vegType = { $in: [foodPreference, "both"] };
  }
  const cooks = await CookProfile.find(cookFilter).populate("user", "name role city").limit(15).lean();

  const cookIds = cooks.map((c) => c._id);
  const [menuItems, mealPlans] = await Promise.all([
    MenuItem.find({ cook: { $in: cookIds }, available: true }).lean(),
    MealPlan.find({ cook: { $in: cookIds } }).lean(),
  ]);

  const cookMealPrice = new Map();
  for (const item of menuItems) {
    const cid = item.cook.toString();
    const prev = cookMealPrice.get(cid);
    if (prev === undefined || item.price < prev) cookMealPrice.set(cid, item.price);
  }
  for (const plan of mealPlans) {
    const cid = plan.cook.toString();
    if (!cookMealPrice.has(cid)) {
      const perMeal = plan.type === "monthly" ? Math.round(plan.price / (30 * plan.mealsPerDay)) : plan.price;
      cookMealPrice.set(cid, perMeal);
    }
  }

  const combos = [];
  for (const pg of pgs) {
    const cleanPg = sanitizeListing(pg, false);
    if (cooks.length === 0) {
      const { score, estimatedMonthlyTotal } = scoreCombination(pg, null, 0, { ...input, foodPreference });
      combos.push({ pg: cleanPg, cook: null, mealPricePerMeal: 0, score, estimatedMonthlyTotal });
    } else {
      for (const cook of cooks) {
        const mealPricePerMeal = cookMealPrice.get(cook._id.toString()) ?? 80;
        const { score, estimatedMonthlyTotal } = scoreCombination(pg, cook, mealPricePerMeal, {
          ...input,
          foodPreference,
        });
        combos.push({
          pg: cleanPg,
          cook: sanitizeCook(cook, false),
          mealPricePerMeal,
          score,
          estimatedMonthlyTotal,
        });
      }
    }
  }

  combos.sort((a, b) => b.score - a.score || a.estimatedMonthlyTotal - b.estimatedMonthlyTotal);
  const top = combos.slice(0, 5);
  const reasons = await aiService.explainMatchResults(input, top);

  return {
    results: top.map((c, idx) => ({
      ...c,
      reason: reasons[idx],
    })),
    appliedFilters: { city: input.city, area, maxRent, roomType: roomType ?? null, foodPreference },
  };
}

export { runSmartMatch, scoreCombination };
