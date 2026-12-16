import { healthRouter } from "./health/health.routes.js";
import { rheaRouter, welcomeRouter } from "./rhea/rhea.routes.js";
import { authRouter } from "./auth/auth.routes.js";
import { pgRouter } from "./pgs/pg.routes.js";
import { adminRouter } from "./admin/admin.routes.js";
import { enquiryRouter } from "./enquiries/enquiry.routes.js";
import { visitRouter } from "./visits/visit.routes.js";
import { cookAccountRouter, cookRouter } from "./cooks/cook.routes.js";
import { menuRouter } from "./menu/menu.routes.js";
import { mealPlanRouter, mealRequestRouter } from "./meals/meal.routes.js";
import { skipRouter } from "./skips/skip.routes.js";
import { paymentRouter } from "./payments/payment.routes.js";
import { matchRouter } from "./match/match.routes.js";
import { uploadRouter } from "./upload/upload.routes.js";
import { notificationRouter, reportRouter, reviewRouter } from "./social/social.routes.js";
// rhea:imports

const modules = [
  { path: "/", router: welcomeRouter },
  { path: "/api/rhea", router: rheaRouter },
  { path: "/health", router: healthRouter },
  { path: "/api/auth", router: authRouter },
  { path: "/api/pgs", router: pgRouter },
  { path: "/api/admin", router: adminRouter },
  { path: "/api/enquiries", router: enquiryRouter },
  { path: "/api/visits", router: visitRouter },
  { path: "/api/cooks", router: cookRouter },
  { path: "/api/cook", router: cookAccountRouter },
  { path: "/api/menu", router: menuRouter },
  { path: "/api/meal-plans", router: mealPlanRouter },
  { path: "/api/meal-requests", router: mealRequestRouter },
  { path: "/api/skips", router: skipRouter },
  { path: "/api/payments", router: paymentRouter },
  { path: "/api/match", router: matchRouter },
  { path: "/api/upload", router: uploadRouter },
  { path: "/api/reviews", router: reviewRouter },
  { path: "/api/reports", router: reportRouter },
  { path: "/api/notifications", router: notificationRouter },
  // rhea:modules
];

export { modules };
