import Fastify from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import { config } from "./config.js";
import "./context.js";
import { registerAuthMiddleware } from "./middleware.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerEventRoutes } from "./routes/events.js";
import { registerRequestRoutes } from "./routes/requests.js";
import { registerActorRoutes } from "./routes/actors.js";
import { registerDetectionRoutes } from "./routes/detections.js";
import { registerCanaryRoutes } from "./routes/canaries.js";
import { registerAnalyticsRoutes } from "./routes/analytics.js";
import { registerSearchRoutes } from "./routes/search.js";
import { registerSystemRoutes } from "./routes/system.js";
import { registerStreamRoute } from "./routes/stream.js";
import { registerAccessLogRoutes } from "./routes/accessLog.js";
import { registerAdminUserRoutes } from "./routes/adminUsers.js";
import { registerAgentRoutes } from "./routes/agents.js";
import { registerLabRoutes, syncLabRunKinds } from "./routes/lab.js";
import { registerMerchantRoutes } from "./routes/merchants.js";
import { registerDatasetRoutes } from "./routes/datasets.js";
import { registerReadinessRoutes } from "./routes/readiness.js";

async function main() {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? "info", base: { service: "admin-api" } },
    trustProxy: 1,
  });

  await app.register(cors, { origin: config.adminWebOrigin, credentials: true });
  await app.register(cookie);

  app.addHook("onSend", async (request, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
    reply.header("Content-Security-Policy", "default-src 'none'");
    reply.header("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
    return payload;
  });

  registerAuthMiddleware(app);

  registerAuthRoutes(app);
  registerEventRoutes(app);
  registerRequestRoutes(app);
  registerAgentRoutes(app);
  registerLabRoutes(app);
  registerMerchantRoutes(app);
  registerReadinessRoutes(app);
  registerDatasetRoutes(app);
  registerActorRoutes(app);
  registerDetectionRoutes(app);
  registerCanaryRoutes(app);
  registerAnalyticsRoutes(app);
  registerSearchRoutes(app);
  registerSystemRoutes(app);
  registerStreamRoute(app);
  registerAccessLogRoutes(app);
  registerAdminUserRoutes(app);

  await app.listen({ port: config.port, host: config.host });
  app.log.info({ msg: "admin-api listening", port: config.port });
  // Lab run kinds to merchant-api: now (it may still be starting, so again shortly) and every 10 minutes.
  void syncLabRunKinds();
  setTimeout(() => void syncLabRunKinds(), 60_000).unref();
  setInterval(() => void syncLabRunKinds(), 10 * 60_000).unref();
}

main().catch((err) => {
  console.error("fatal startup error", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
