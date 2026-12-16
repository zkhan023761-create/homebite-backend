/**
 * Shared monthly budget formula:
 * monthlyTotal = rent + (mealPrice * mealsPerDay * days)
 */
function calculateMonthlyTotal({ rent = 0, mealPrice = 0, mealsPerDay = 2, days = 30 }) {
  return Number(rent) + Number(mealPrice) * Number(mealsPerDay) * Number(days);
}

export { calculateMonthlyTotal };
