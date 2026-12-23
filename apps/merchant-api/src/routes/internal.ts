import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { MerchantTx } from "@honeypot/merchant-db";
import type { Deps } from "../context.js";
import { safeEqual, sha256 } from "../crypto.js";
import { displayKey, generateKey, hashKey } from "../keys.js";
import { randomString } from "../ids.js";
import { overview, listVisits, listOrders, getOrder, type Scope } from "../queries.js";
import { buildVisitDetail } from "../visitDetail.js";
import { applyLabOutcomes, labRunsInput, outcomeInput, setOrderOutcome, syncLabRunKinds } from "../outcomes.js";
import { MERCHANT_LAB_LABEL_RE } from "@honeypot/detection";
import { RUNNER_PREFIX } from "@honeypot/readiness-server";
import { ml } from "../ml/runtime.js";
import { VERSION_RE } from "../ml/bundle.js";
import { closeLabRun, createLabRun, getLabRun, labRunInput, labRunResultInput, listLabRuns, nextBefore, saveLabRunResult, LAB_RUN_AGENTS } from "../labRuns.js";

/**
 * Internal admin API — only for admin-api, never routed by nginx. admin-api authenticates the
 * honeypot admin (superadmin/admin), writes its own access log, and forwards here with the shared
 * MERCHANT_INTERNAL_TOKEN plus the admin's name for our audit trail. Runs as merchant_admin, so it
 * sees every merchant; `merchant_id` narrows any list to one.
 */
const MERCHANT_RE = /^mer_[0-9A-HJKMNP-TV-Z]{8}$/;

export function registerInternal(app: FastifyInstance, deps: Deps) {
  app.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith("/internal/")) return;
    // Readiness runners authenticate with their own token (packages/readiness-server).
    if (request.url.startsWith(RUNNER_PREFIX) && !/\.\.|%2e|%2f/i.test(request.url)) return;
    const token = request.headers["x-internal-token"];
    if (typeof token !== "string" || !safeEqual(token, deps.config.internalToken)) {
      reply.callNotFound();
      return reply;
    }
  });

  const adminName = (r: FastifyRequest) => {
    const n = r.headers["x-admin-user"];
    return typeof n === "string" && /^[A-Za-z0-9_.@-]{1,64}$/.test(n) ? n : "unknown";
  };
  const scopeOf = (r: FastifyRequest): Scope | null => {
    const q = r.query as Record<string, string>;
    if (q.merchant_id && !MERCHANT_RE.test(q.merchant_id)) return null;
    return { merchantId: q.merchant_id || null, livemode: q.mode === "live" };
  };
  // "Test runs only" (lab=1) or one run (run=<label>): the same filter for visits, orders and the overview.
  const labFilterOf = (r: FastifyRequest) => {
    const q = r.query as Record<string, string>;
    return { labOnly: q.lab === "1", labLabel: q.run && /^[A-Za-z0-9._-]{1,64}$/.test(q.run) ? q.run : undefined };
  };
  const tx = <T>(fn: (tx: MerchantTx) => Promise<T>) => deps.admin.begin(fn) as Promise<T>;
  const notFound = (reply: FastifyReply) => reply.status(404).send({ error: { code: "not_found", message: "Not found" } });
  const auditRow = (t: MerchantTx, merchantId: string, admin: string, action: string, detail: object = {}) =>
    t`INSERT INTO merchant_audit (merchant_id, actor, action, detail) VALUES (${merchantId}, ${`admin:${admin}`}, ${action}, ${t.json(detail as any)})`;

  async function createInvite(t: MerchantTx, merchantId: string, email: string, role: string, admin: string) {
    const token = randomString(40);
    await t`INSERT INTO merchant_invites (token_hash, merchant_id, email, role, created_by, expires_at)
            VALUES (${sha256(token)}, ${merchantId}, ${email.toLowerCase()}, ${role}, ${`admin:${admin}`}, ${new Date(Date.now() + 7 * 86400_000)})`;
    return `${deps.config.dashboardUrl}/m/invite/${token}`;
  }

  app.get("/internal/merchants", async (request, reply) => {
    const status = (request.query as Record<string, string>).status;
    const rows = await tx((t) => t`
      SELECT m.merchant_id, m.status, m.company, m.website, m.contact_email, m.platform, m.monthly_checkouts, m.created_at, m.reviewed_at, m.reviewed_by,
             (SELECT count(*)::int FROM merchant_users u WHERE u.merchant_id = m.merchant_id) AS users,
             (SELECT count(*)::int FROM merchant_domains d WHERE d.merchant_id = m.merchant_id AND d.verified_at IS NOT NULL) AS verified_domains,
             (SELECT count(*)::int FROM merchant_visits v WHERE v.merchant_id = m.merchant_id AND v.last_at > now() - interval '7 days') AS visits_7d,
             (SELECT count(*)::int FROM assessments a WHERE a.merchant_id = m.merchant_id AND a.created_at > now() - interval '7 days') AS assessments_7d,
             (SELECT max(e.created_at) FROM merchant_events e WHERE e.merchant_id = m.merchant_id) AS last_event_at
      FROM merchants m
      ${status ? t`WHERE m.status = ${status}` : t``}
      ORDER BY (m.status = 'pending') DESC, m.created_at DESC LIMIT 500`);
    return reply.send({ merchants: rows });
  });

  app.get<{ Params: { id: string } }>("/internal/merchants/:id", async (request, reply) => {
    if (!MERCHANT_RE.test(request.params.id)) return notFound(reply);
    const id = request.params.id;
    const out = await tx(async (t) => {
      const [m] = await t`SELECT * FROM merchants WHERE merchant_id = ${id}`;
      if (!m) return null;
      return {
        merchant: m,
        users: await t`SELECT user_id, email, name, role, disabled, created_at, last_login_at FROM merchant_users WHERE merchant_id = ${id} ORDER BY created_at`,
        invites: await t`SELECT email, role, created_by, created_at, expires_at, used_at FROM merchant_invites WHERE merchant_id = ${id} ORDER BY created_at DESC LIMIT 20`,
        domains: await t`SELECT host, verified_at, verified_method, created_at FROM merchant_domains WHERE merchant_id = ${id} ORDER BY created_at`,
        keys: await t`SELECT kind, livemode, display, created_at, last_used_at, revoked_at FROM api_keys WHERE merchant_id = ${id} ORDER BY created_at DESC`,
        webhooks: await t`SELECT url, livemode, created_at, disabled_at FROM webhook_endpoints WHERE merchant_id = ${id} ORDER BY created_at DESC`,
        audit: await t`SELECT actor, action, detail, created_at FROM merchant_audit WHERE merchant_id = ${id} ORDER BY created_at DESC LIMIT 50`,
      };
    });
    if (!out) return notFound(reply);
    return reply.send(out);
  });

  app.post<{ Params: { id: string } }>("/internal/merchants/:id/approve", async (request, reply) => {
    if (!MERCHANT_RE.test(request.params.id)) return notFound(reply);
    const admin = adminName(request);
    const out = await tx(async (t) => {
      const [m] = await t`UPDATE merchants SET status = 'approved', reviewed_at = now(), reviewed_by = ${admin}
                          WHERE merchant_id = ${request.params.id} AND status IN ('pending', 'declined') RETURNING merchant_id, contact_email`;
      if (!m) return null;
      // Test public key straight away, so the tag snippet is ready on first sign-in.
      const value = generateKey("public", false);
      await t`INSERT INTO api_keys (merchant_id, kind, livemode, key_hash, public_value, display, created_by)
              VALUES (${m.merchant_id}, 'public', false, ${hashKey(value)}, ${value}, ${displayKey(value)}, ${`admin:${admin}`})`;
      const inviteUrl = await createInvite(t, m.merchant_id, m.contact_email, "owner", admin);
      await auditRow(t, m.merchant_id, admin, "merchant.approved");
      return { merchant_id: m.merchant_id, invite_url: inviteUrl, invite_email: m.contact_email };
    });
    if (!out) return reply.status(409).send({ error: { code: "invalid_state", message: "Only pending or declined merchants can be approved." } });
    return reply.send(out);
  });

  app.post<{ Params: { id: string } }>("/internal/merchants/:id/decline", async (request, reply) => {
    if (!MERCHANT_RE.test(request.params.id)) return notFound(reply);
    const admin = adminName(request);
    const ok = await tx(async (t) => {
      const r = await t`UPDATE merchants SET status = 'declined', reviewed_at = now(), reviewed_by = ${admin} WHERE merchant_id = ${request.params.id} AND status = 'pending' RETURNING 1`;
      if (r.length) await auditRow(t, request.params.id, admin, "merchant.declined");
      return r.length > 0;
    });
    if (!ok) return reply.status(409).send({ error: { code: "invalid_state", message: "Only pending merchants can be declined." } });
    return reply.send({ ok: true });
  });

  app.post<{ Params: { id: string } }>("/internal/merchants/:id/status", async (request, reply) => {
    if (!MERCHANT_RE.test(request.params.id)) return notFound(reply);
    const body = z.object({ status: z.enum(["approved", "suspended"]) }).safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: { code: "invalid_request", message: "status must be approved or suspended" } });
    const admin = adminName(request);
    const ok = await tx(async (t) => {
      const r = await t`UPDATE merchants SET status = ${body.data.status} WHERE merchant_id = ${request.params.id} AND status IN ('approved', 'suspended') RETURNING 1`;
      if (r.length) {
        if (body.data.status === "suspended") await t`DELETE FROM merchant_user_sessions WHERE merchant_id = ${request.params.id}`;
        await auditRow(t, request.params.id, admin, `merchant.${body.data.status === "suspended" ? "suspended" : "reactivated"}`);
      }
      return r.length > 0;
    });
    if (!ok) return reply.status(409).send({ error: { code: "invalid_state", message: "Merchant must be approved or suspended." } });
    return reply.send({ ok: true });
  });

  app.post<{ Params: { id: string } }>("/internal/merchants/:id/invite", async (request, reply) => {
    if (!MERCHANT_RE.test(request.params.id)) return notFound(reply);
    const body = z.object({ email: z.string().email().max(254).optional(), role: z.enum(["owner", "developer", "analyst"]).default("owner") }).safeParse(request.body ?? {});
    if (!body.success) return reply.status(400).send({ error: { code: "invalid_request", message: "Invalid email or role" } });
    const admin = adminName(request);
    const out = await tx(async (t) => {
      const [m] = await t`SELECT merchant_id, contact_email FROM merchants WHERE merchant_id = ${request.params.id} AND status = 'approved'`;
      if (!m) return null;
      const email = body.data.email ?? m.contact_email;
      const url = await createInvite(t, m.merchant_id, email, body.data.role, admin);
      await auditRow(t, m.merchant_id, admin, "invite.created", { email, role: body.data.role });
      return { invite_url: url, invite_email: email };
    });
    if (!out) return reply.status(409).send({ error: { code: "invalid_state", message: "Approve the merchant first." } });
    return reply.send(out);
  });

  // Lab runs on merchant sites, per label — admin-api merges these into the lab scorecard.
  app.get("/internal/lab-visits", async (request, reply) => {
    const labels = String((request.query as Record<string, string>).labels ?? "").split(",").filter((l) => /^[A-Za-z0-9._-]{1,64}$/.test(l)).slice(0, 500);
    if (!labels.length) return reply.send({ runs: [] });
    const runs = await tx((t) => t`
      SELECT v.lab_label AS label, count(*)::int AS visits, max(v.last_at) AS last_seen,
             (SELECT jsonb_object_agg(bucket, n) FROM (SELECT bucket, count(*)::int AS n FROM merchant_visits x WHERE x.lab_label = v.lab_label AND x.lab_verified GROUP BY bucket) b) AS buckets,
             count(*) FILTER (WHERE v.proven)::int AS proven,
             array_remove(array_agg(DISTINCT v.agent), NULL) AS detected_agents,
             array_agg(DISTINCT m.company) AS sites
      FROM merchant_visits v JOIN merchants m USING (merchant_id)
      WHERE v.lab_verified AND v.lab_label = ANY(${labels}::text[])
      GROUP BY v.lab_label`);
    return reply.send({ runs });
  });

  // Who opened the public merchant pages (pageHits.ts).
  app.get("/internal/page-hits", async (request, reply) => {
    const q = request.query as Record<string, string>;
    const days = Math.min(Math.max(Number(q.days) || 7, 1), 365);
    const since = new Date(Date.now() - days * 86400_000);
    const path = q.path && /^\/[a-z0-9/._-]{1,100}$/.test(q.path) ? q.path : null;
    const out = await tx(async (t) => {
      const scope = path ? t`AND path = ${path}` : t``;
      return {
        days,
        by_page: await t`SELECT path, count(*)::int AS hits, count(DISTINCT coalesce(host(ip), user_agent))::int AS visitors, max(created_at) AS last_at FROM public_page_hits WHERE created_at >= ${since} ${scope} GROUP BY path ORDER BY hits DESC`,
        by_country: await t`SELECT coalesce(country, '?') AS country, count(*)::int AS hits FROM public_page_hits WHERE created_at >= ${since} ${scope} GROUP BY 1 ORDER BY hits DESC LIMIT 30`,
        agents: await t`SELECT agent, count(*)::int AS hits, max(created_at) AS last_at FROM public_page_hits WHERE created_at >= ${since} AND agent IS NOT NULL ${scope} GROUP BY agent ORDER BY hits DESC LIMIT 30`,
        hits: await t`SELECT created_at, path, status, host(ip) AS ip, country, network, user_agent, referrer, agent FROM public_page_hits WHERE created_at >= ${since} ${scope} ORDER BY created_at DESC LIMIT 300`,
      };
    });
    return reply.send(out);
  });

  // Site alerts (siteAlerts.ts), newest first. The count (no visitor data) drives the nav badge.
  app.get("/internal/site-alerts", async (_request, reply) => {
    const alerts = await tx((t) => t`SELECT alert_id::text AS id, created_at, kind, path, host(ip) AS ip, country, network, user_agent, agent, company, delivered_at, delivery_error FROM public_site_alerts ORDER BY created_at DESC LIMIT 100`);
    return reply.send({ alerts, push_configured: Boolean(deps.config.alerts.url) });
  });
  app.get("/internal/site-alerts/count", async (request, reply) => {
    const since = (request.query as Record<string, string>).since;
    const from = since && !Number.isNaN(Date.parse(since)) ? new Date(since) : new Date(Date.now() - 7 * 86400_000);
    const [r] = await tx((t) => t`SELECT count(*)::int AS n, max(created_at) AS last_at FROM public_site_alerts WHERE created_at > ${from}`);
    return reply.send({ new_count: r!.n, last_at: r!.last_at });
  });

  // Cross-merchant data, optionally filtered to one merchant.
  app.get("/internal/overview", async (request, reply) => {
    const s = scopeOf(request);
    if (!s) return notFound(reply);
    const days = Math.min(Math.max(Number((request.query as any).days) || 7, 1), 90);
    return reply.send(await tx((t) => overview(t, s, days, labFilterOf(request))));
  });
  app.get("/internal/visits", async (request, reply) => {
    const s = scopeOf(request);
    if (!s) return notFound(reply);
    const q = request.query as Record<string, string>;
    const mlOn = ml().enabled;
    const modelFilter = ["disagree", "automated", "human", "scored"].includes(q.model ?? "") ? (q.model as "disagree") : undefined;
    return reply.send({ visits: await tx((t) => listVisits(t, s, {
      includeModel: mlOn, model: mlOn ? modelFilter : undefined,
      modelAgent: mlOn && /^[a-z_]{1,40}$/.test(q.model_agent ?? "") ? q.model_agent : undefined,
      modelVersion: mlOn && VERSION_RE.test(q.model_version ?? "") ? q.model_version : undefined,
      driver: q.driver || undefined, agentsOnly: q.agents === "1", bucket: q.bucket || undefined, labOnly: q.lab === "1", labLabel: q.run && /^[A-Za-z0-9._-]{1,64}$/.test(q.run) ? q.run : undefined, before: q.before, limit: Number(q.limit) || 50 })) });
  });
  app.get<{ Params: { id: string } }>("/internal/visits/:id", async (request, reply) => {
    const s = scopeOf(request);
    if (!s) return notFound(reply);
    const out = await tx((t) => buildVisitDetail(t, s, request.params.id, "admin"));
    return out ? reply.send(out) : notFound(reply);
  });
  app.get("/internal/orders", async (request, reply) => {
    const s = scopeOf(request);
    if (!s) return notFound(reply);
    const q = request.query as Record<string, string>;
    const mlOn = ml().enabled;
    const modelFilter = ["disagree", "automated", "human", "scored"].includes(q.model ?? "") ? (q.model as "disagree") : undefined;
    return reply.send({ orders: await tx((t) => listOrders(t, s, { ...labFilterOf(request), decision: q.decision || undefined, driver: q.driver || undefined, before: q.before, limit: Number(q.limit) || 50,
      includeModel: mlOn, model: mlOn ? modelFilter : undefined, modelAgent: mlOn && /^[a-z_]{1,40}$/.test(q.model_agent ?? "") ? q.model_agent : undefined })) });
  });
  app.get<{ Params: { id: string } }>("/internal/orders/:id", async (request, reply) => {
    const s = scopeOf(request);
    if (!s) return notFound(reply);
    const out = await tx((t) => getOrder(t, s, request.params.id, ml().enabled));
    return out ? reply.send(out) : notFound(reply);
  });

  // A uHoney admin sets what really happened to an order.
  app.post<{ Params: { id: string } }>("/internal/orders/:id/outcome", async (request, reply) => {
    const s = scopeOf(request);
    if (!s) return notFound(reply);
    const body = outcomeInput.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: { code: "invalid_request", message: "Choose an outcome; a note can be up to 500 characters." } });
    const admin = adminName(request);
    const out = await tx(async (t) => {
      const r = await setOrderOutcome(t, s, request.params.id, body.data, `admin:${admin}`);
      if (r) await auditRow(t, r.merchantId, admin, "order.outcome", { assessment_id: request.params.id, outcome: body.data.outcome });
      return r;
    });
    return out ? reply.status(201).send({ ok: true }) : notFound(reply);
  });

  // ML in shadow (docs/ML.md): status and the admin switches. With ML_ENABLED off this only reports "off".
  app.get("/internal/ml", async (_request, reply) => {
    const rt = ml();
    return reply.send({ ...rt.status(), versions: rt.versions() });
  });
  const mlInput = z.object({ scoring: z.boolean(), api: z.boolean(), version: z.string().regex(VERSION_RE).nullable() });
  app.post("/internal/ml", async (request, reply) => {
    const rt = ml();
    if (!rt.enabled) return reply.status(409).send({ error: { code: "ml_disabled", message: "ML is off on this server (ML_ENABLED). Nothing can be switched on from the dashboard." } });
    const body = mlInput.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: { code: "invalid_request", message: "Send scoring, api and version." } });
    const { scoring, version } = body.data;
    const api = body.data.api && scoring;  // the API switch only means something while scoring is on
    if (scoring && !version) return reply.status(400).send({ error: { code: "invalid_request", message: "Choose a model version to score with." } });
    if (version) {
      const err = rt.tryLoad(version);
      if (err) return reply.status(400).send({ error: { code: "model_not_loadable", message: `Model ${version} can't be used: ${err}` } });
    }
    await deps.admin`UPDATE ml_settings SET scoring = ${scoring}, api = ${api}, version = ${version}, updated_at = now(), updated_by = ${`admin:${adminName(request)}`} WHERE id`;
    await rt.refresh(deps.admin);
    return reply.send({ ...rt.status(), versions: rt.versions() });
  });

  // Merchant test runs (labRuns.ts): every merchant's, or one merchant's; a uHoney admin can create
  // one for a merchant (created_by_kind 'uhoney') and close any.
  app.get("/internal/merchant-lab-runs", async (request, reply) => {
    const s = scopeOf(request);
    if (!s) return notFound(reply);
    const q = request.query as Record<string, string>;
    const limit = Math.min(Math.max(Number(q.limit) || 25, 1), 200);
    const runs = await tx((t) => listLabRuns(t, s.merchantId, deps.config.labLinkSecret ?? "", { limit, before: q.before }));
    return reply.send({ enabled: Boolean(deps.config.labLinkSecret), agents: LAB_RUN_AGENTS, runs, next_before: nextBefore(runs, limit) });
  });
  app.get<{ Params: { label: string } }>("/internal/merchant-lab-runs/:label", async (request, reply) => {
    if (!MERCHANT_LAB_LABEL_RE.test(request.params.label)) return notFound(reply);
    const out = await tx((t) => getLabRun(t, null, request.params.label, deps.config.labLinkSecret ?? "", "admin", true));
    return out ? reply.send(out) : notFound(reply);
  });
  app.post<{ Params: { id: string } }>("/internal/merchants/:id/lab-runs", async (request, reply) => {
    if (!MERCHANT_RE.test(request.params.id)) return notFound(reply);
    const body = labRunInput.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: { code: "invalid_request", message: body.error.issues[0]?.message ?? "Invalid test run." } });
    const admin = adminName(request);
    const out = await tx(async (t) => {
      const [m] = await t`SELECT 1 FROM merchants WHERE merchant_id = ${request.params.id} AND status = 'approved'`;
      if (!m) return null;
      const r = await createLabRun(t, request.params.id, body.data, { kind: "uhoney", name: `admin:${admin}` }, deps.config.labLinkSecret ?? "");
      if (r.ok) await auditRow(t, request.params.id, admin, "lab_run.created", { label: r.run.label, kind: r.run.kind, agent: r.run.agent });
      return r;
    });
    if (!out) return notFound(reply);
    if (!out.ok) return reply.status(400).send({ error: { code: "invalid_request", message: out.error } });
    return reply.status(201).send({ run: out.run, link: out.link });
  });
  app.post<{ Params: { label: string } }>("/internal/merchant-lab-runs/:label/close", async (request, reply) => {
    const admin = adminName(request);
    const out = await tx(async (t) => {
      const r = await closeLabRun(t, null, request.params.label);
      if (r) await auditRow(t, r.merchant_id, admin, "lab_run.closed", { label: r.label });
      return r;
    });
    return out ? reply.send({ run: out }) : notFound(reply);
  });

  // What happened in a test run (where the agent ran, interventions, verified order, transcript, log),
  // reported by the Manager. Training labels for the dataset export.
  app.post<{ Params: { label: string } }>("/internal/merchant-lab-runs/:label/result", { bodyLimit: 1_500_000 }, async (request, reply) => {
    const body = labRunResultInput.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: { code: "invalid_request", message: body.error.issues[0]?.message ?? "Invalid result." } });
    const admin = adminName(request);
    const out = await tx(async (t) => {
      const r = await saveLabRunResult(t, request.params.label, body.data, `admin:${admin}`);
      if (r) await auditRow(t, r.merchant_id, admin, "lab_run.result", { label: r.label, verdict: r.verdict, outcome: r.outcome });
      return r;
    });
    return out ? reply.status(201).send({ result: out }) : notFound(reply);
  });

  // Lab run kinds (agent or human), from admin-api: orders from these runs get their known outcome.
  app.post("/internal/lab-runs", async (request, reply) => {
    const body = labRunsInput.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: { code: "invalid_request", message: "runs: [{ label, kind: agent | human }]" } });
    const stored = await syncLabRunKinds(deps.admin, body.data.runs);
    return reply.send({ stored, outcomes_recorded: await applyLabOutcomes(deps.admin) });
  });
}
