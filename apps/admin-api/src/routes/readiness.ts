import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config.js";
import { audit } from "../audit.js";

/**
 * Agent Readiness (docs/agent-readiness/product-discovery.md §0): a thin proxy to merchant-api's
 * /internal/readiness/*. Any admin reads; only a superadmin changes the evidence setting, runner tokens, plans or stored scores.
 */
const QUERY = new Set(["host", "merchant_id", "limit"]);
const RUN_ID = /^rr_[A-Za-z0-9]{20}$/;
const EVIDENCE_ID = /^ev_[A-Za-z0-9]{20}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notFound = (reply: FastifyReply) => reply.status(404).send({ error: { code: "not_found", message: "Not found" } });
const superadminOnly = (request: FastifyRequest, reply: FastifyReply, what: string) => {
  if (request.adminSession!.role === "superadmin") return false;
  reply.status(403).send({ error: { code: "forbidden", message: `Only a superadmin can change ${what}.` } });
  return true;
};

async function forward(request: FastifyRequest, reply: FastifyReply, method: "GET" | "POST", path: string, opts: { body?: unknown; binary?: boolean } = {}) {
  if (!config.merchantInternalUrl || !config.merchantInternalToken) {
    return reply.status(503).send({ error: { code: "merchants_disabled", message: "The merchant service is not configured (MERCHANT_INTERNAL_URL / MERCHANT_INTERNAL_TOKEN)." } });
  }
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries((request.query ?? {}) as Record<string, string>)) if (QUERY.has(k) && typeof v === "string") q.set(k, v.slice(0, 253));
  try {
    const res = await fetch(`${config.merchantInternalUrl}/internal/readiness/${path}${q.size ? `?${q}` : ""}`, {
      method,
      headers: {
        "x-internal-token": config.merchantInternalToken,
        "x-admin-user": request.adminSession!.username,
        ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    if (opts.binary && res.ok) {
      const bytes = Buffer.from(await res.arrayBuffer());
      return reply
        .status(200)
        .type(res.headers.get("content-type") ?? "application/octet-stream")
        .header("Cache-Control", "private, max-age=300")
        .header("Content-Security-Policy", "default-src 'none'")
        .header("X-Content-Type-Options", "nosniff")
        .send(bytes);
    }
    return reply.status(res.status).type("application/json").send(await res.text());
  } catch {
    return reply.status(502).send({ error: { code: "merchant_service_unavailable", message: "The merchant service did not answer." } });
  }
}

export function registerReadinessRoutes(app: FastifyInstance) {
  const param = (r: FastifyRequest) => (r.params as { id: string }).id;
  const log = (r: FastifyRequest, action: string, target: string | null, meta: Record<string, unknown> = {}) => audit(r.adminSession!.adminUserId, action, target, null, meta);

  app.get("/api/readiness/sites", async (request, reply) => forward(request, reply, "GET", "sites"));
  app.get("/api/readiness/runs", async (request, reply) => forward(request, reply, "GET", "runs"));
  app.get("/api/readiness/runs/:id", async (request, reply) => {
    if (!RUN_ID.test(param(request))) return notFound(reply);
    return forward(request, reply, "GET", `runs/${param(request)}`);
  });
  // Fix with AI: any admin builds the prompt for a run.
  app.post("/api/readiness/runs/:id/fix-prompt", async (request, reply) => {
    if (!RUN_ID.test(param(request))) return notFound(reply);
    const b = (request.body ?? {}) as Record<string, unknown>;
    const findings = Array.isArray(b.findings) ? b.findings.filter((x): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) < 500).slice(0, 500) : [];
    const event = b.event === "copy" || b.event === "download" ? b.event : "preview";
    return forward(request, reply, "POST", `runs/${param(request)}/fix-prompt`, { body: { findings, event } });
  });

  // Plans and per-merchant entitlements: any admin reads; only a superadmin changes them.
  app.get("/api/readiness/plans", async (request, reply) => forward(request, reply, "GET", "plans"));
  app.post("/api/readiness/plans", async (request, reply) => {
    if (superadminOnly(request, reply, "plans")) return;
    const b = (request.body ?? {}) as Record<string, unknown>;
    const body = {
      plan_id: String(b.plan_id ?? "").slice(0, 40), name: String(b.name ?? "").slice(0, 80),
      limits: b.limits && typeof b.limits === "object" && !Array.isArray(b.limits) ? b.limits : {}, make_default: b.make_default === true,
    };
    await log(request, "readiness_plan_save", body.plan_id, { make_default: body.make_default });
    return forward(request, reply, "POST", "plans", { body });
  });
  app.post("/api/readiness/entitlements", async (request, reply) => {
    if (superadminOnly(request, reply, "merchant plans")) return;
    const b = (request.body ?? {}) as Record<string, unknown>;
    const body = {
      merchant_id: String(b.merchant_id ?? "").slice(0, 20), plan_id: typeof b.plan_id === "string" ? b.plan_id.slice(0, 40) : null,
      overrides: b.overrides && typeof b.overrides === "object" && !Array.isArray(b.overrides) ? b.overrides : {},
    };
    await log(request, "readiness_entitlement_save", body.merchant_id, { plan_id: body.plan_id });
    return forward(request, reply, "POST", "entitlements", { body });
  });
  app.post("/api/readiness/rescore", async (request, reply) => {
    if (superadminOnly(request, reply, "stored scores")) return;
    await log(request, "readiness_rescore", null);
    return forward(request, reply, "POST", "rescore", { body: {} });
  });

  app.get("/api/readiness/evidence/:id", async (request, reply) => {
    if (!EVIDENCE_ID.test(param(request))) return notFound(reply);
    return forward(request, reply, "GET", `evidence/${param(request)}`, { binary: true });
  });
  // Screenshot storage and deletion (cost). Any admin deletes selected / per run / per site; only a superadmin deletes all.
  app.get("/api/readiness/storage", async (request, reply) => forward(request, reply, "GET", "storage"));
  app.post("/api/readiness/evidence/delete", async (request, reply) => {
    const b = (request.body ?? {}) as Record<string, unknown>;
    const ids = Array.isArray(b.evidence_ids) ? b.evidence_ids.filter((x): x is string => typeof x === "string" && EVIDENCE_ID.test(x)).slice(0, 1000) : undefined;
    const body = b.all === true
      ? { all: true, confirm: typeof b.confirm === "string" ? b.confirm.slice(0, 60) : "" }
      : ids?.length ? { evidence_ids: ids }
        : typeof b.run_id === "string" && RUN_ID.test(b.run_id) ? { run_id: b.run_id }
          : typeof b.host === "string" ? { host: b.host.slice(0, 253) } : null;
    if (!body) return reply.status(400).send({ error: { code: "invalid_request", message: "Say which screenshots to delete: evidence_ids, run_id, host, or all." } });
    if ("all" in body && superadminOnly(request, reply, "every screenshot at once")) return;
    const scope = "all" in body ? "all" : "evidence_ids" in body ? `${ids!.length} selected` : "run_id" in body ? `run ${body.run_id}` : `host ${body.host}`;
    await log(request, "all" in body ? "readiness_evidence_delete_all" : "readiness_evidence_delete", null, { scope });
    return forward(request, reply, "POST", "evidence/delete", { body });
  });

  app.get("/api/readiness/agents", async (request, reply) => forward(request, reply, "GET", "agents"));

  app.get("/api/readiness/settings", async (request, reply) => forward(request, reply, "GET", "settings"));
  app.post("/api/readiness/settings", async (request, reply) => {
    if (superadminOnly(request, reply, "the evidence setting")) return;
    const b = (request.body ?? {}) as Record<string, unknown>;
    const body = { enabled: b.enabled === true, resolution: typeof b.resolution === "string" ? b.resolution : "standard", failures_only: b.failures_only === true };
    await log(request, "readiness_settings", null, body);
    return forward(request, reply, "POST", "settings", { body });
  });

  app.get("/api/readiness/runner-tokens", async (request, reply) => {
    if (superadminOnly(request, reply, "runner tokens")) return;
    return forward(request, reply, "GET", "runner-tokens");
  });
  app.post("/api/readiness/runner-tokens", async (request, reply) => {
    if (superadminOnly(request, reply, "runner tokens")) return;
    const name = String(((request.body ?? {}) as { name?: unknown }).name ?? "").slice(0, 80);
    await log(request, "readiness_runner_token_create", null, { name });
    return forward(request, reply, "POST", "runner-tokens", { body: { name } });
  });
  app.post("/api/readiness/runner-tokens/:id/revoke", async (request, reply) => {
    if (superadminOnly(request, reply, "runner tokens")) return;
    if (!UUID.test(param(request))) return notFound(reply);
    await log(request, "readiness_runner_token_revoke", param(request));
    return forward(request, reply, "POST", `runner-tokens/${param(request)}/revoke`, { body: {} });
  });

  app.get("/api/readiness/requests", async (request, reply) => forward(request, reply, "GET", "requests"));
  app.post("/api/readiness/requests", async (request, reply) => {
    const b = (request.body ?? {}) as Record<string, unknown>;
    const body = { host: String(b.host ?? "").slice(0, 253), depth: typeof b.depth === "string" ? b.depth : undefined, note: typeof b.note === "string" ? b.note.slice(0, 500) : undefined };
    await log(request, "readiness_request_create", null, { host: body.host });
    return forward(request, reply, "POST", "requests", { body });
  });
  app.post("/api/readiness/requests/:id/cancel", async (request, reply) => {
    if (!UUID.test(param(request))) return notFound(reply);
    await log(request, "readiness_request_cancel", param(request));
    return forward(request, reply, "POST", `requests/${param(request)}/cancel`, { body: {} });
  });
}
