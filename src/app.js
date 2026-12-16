import { createApp } from "@rheajs/core";

import { env } from "./config/env.js";
import { modules } from "./modules/index.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { ensureAdminUser, ensureUserStore } from "./modules/auth/auth.repository.js";

function buildApp() {
  const app = createApp({
    env: env.NODE_ENV,
    logger: { level: env.LOG_LEVEL },
    cors: { origin: env.CORS_ORIGIN, credentials: env.AUTH_REFRESH_COOKIE },
    trustProxy: env.TRUST_PROXY > 0 ? env.TRUST_PROXY : false,
    // Generous global rate limit for normal navigation; auth routes keep stricter per-route limiters.
    rateLimit: { windowMs: 60_000, limit: env.NODE_ENV === "production" ? 600 : 2000 },
    // MongoDB: refuse bodies with $-operator keys such as {"$ne": null}, the classic login bypass.
    rejectOperatorKeys: true,
    // Allow multipart/form-data for audio (/api/menu/voice) and image (/api/upload) uploads.
    requireJson: false,
  });

  // Connect before listening (startup fails clearly if the database is down) and close after the server stops.
  app.hook("beforeStart", async () => {
    await connectDatabase(app.logger);
    await ensureUserStore();
    await ensureAdminUser();
  });
  app.hook("afterShutdown", () => disconnectDatabase());

  for (const m of modules) app.mount(m.path, m.router);
  return app;
}

export { buildApp };
