import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  ADMIN_ENTITLEMENTS, FEATURES, HOST_RE, EVIDENCE_KEY_RE, IMAGE_TYPES, MAX_TEXT_EVIDENCE_BYTES, RESOLUTIONS, buildFixPrompt, can, imageSize, limitOf,
  parseScanResult, runnerEvidencePolicy, scoreScan, validateLimits, type Entitlements, type ImageType,
} from "@honeypot/readiness-core";
import type { ReadinessAdapter, Tx } from "./adapter.js";
import { pgEvidenceStore, type EvidenceStore } from "./evidenceStore.js";
import {
  EVIDENCE_ID_RE, RUN_ID_RE, RUN_LIST_COLUMNS, audit, deleteImages, entitlementsFor, storageSummary, latestPerHost, newRunnerToken, randomId, readSettings,
  rescoreAll, runDetail, saveResult, sha256,
} from "./store.js";

export const RUNNER_PREFIX = "/internal/readiness/runner/";

export interface ReadinessDeps {
  adapter: ReadinessAdapter;
  /** Screenshot storage (S3). null: no bucket configured, so screenshots are refused and reported as off. */
  images: EvidenceStore | null;
}

const notFound = (reply: FastifyReply) => reply.status(404).send({ error: { code: "not_found", message: "Not found" } });
const bad = (reply: FastifyReply, message: string, details?: unknown) =>
  reply.status(400).send({ error: { code: "invalid_request", message, ...(details ? { details } : {}) } });
const conflict = (reply: FastifyReply, message: string) => reply.status(409).send({ error: { code: "invalid_state", message } });

const openRunInput = z.object({
  site: z.string().trim().toLowerCase().regex(HOST_RE),
  agent_id: z.string().regex(/^[a-z0-9-]{1,40}$/).default("claude-in-chrome"),
  depth: z.enum(["quick", "standard", "deep", "transaction"]).default("standard"),
  operator: z.string().trim().min(1).max(80).default("claude-code"),
  runner_kind: z.enum(["local", "cloud"]).default("local"),
  request_id: z.string().uuid().nullish(),
});
const settingsInput = z.object({ enabled: z.boolean(), resolution: z.enum(["low", "standard", "high"]), failures_only: z.boolean() });
export const DELETE_ALL_PHRASE = "DELETE ALL SCREENSHOTS";
const deleteInput = z
  .object({
    evidence_ids: z.array(z.string().regex(/^ev_[A-Za-z0-9]{20}$/)).min(1).max(1000).optional(),
    run_id: z.string().regex(/^rr_[A-Za-z0-9]{20}$/).optional(),
    host: z.string().trim().toLowerCase().regex(HOST_RE).optional(),
    all: z.literal(true).optional(),
    confirm: z.string().max(60).optional(),
  })
  .refine((d) => [d.evidence_ids, d.run_id, d.host, d.all].filter((x) => x !== undefined).length === 1, "Give exactly one of evidence_ids, run_id, host, all.");

const requestInput = z.object({
  host: z.string().trim().toLowerCase().regex(HOST_RE),
  agent_id: z.string().regex(/^[a-z0-9-]{1,40}$/).default("claude-in-chrome"),
  depth: z.enum(["quick", "standard", "deep"]).default("standard"),
  note: z.string().trim().max(500).optional(),
});

const fixPromptInput = z.object({
  findings: z.array(z.number().int().min(0).max(499)).max(500),
  /** preview: building while selecting (not logged); copy / download: the merchant took it (logged). */
  event: z.enum(["preview", "copy", "download"]).default("preview"),
});
const PLAN_ID_RE = /^[a-z0-9_]{1,40}$/;
const MERCHANT_ID_RE = /^mer_[0-9A-HJKMNP-TV-Z]{8}$/;
const planInput = z.object({
  plan_id: z.string().regex(PLAN_ID_RE),
  name: z.string().trim().min(1).max(80),
  limits: z.record(z.unknown()),
  make_default: z.boolean().default(false),
});
const entitlementInput = z.object({
  merchant_id: z.string().regex(MERCHANT_ID_RE),
  /** null with no overrides: back to the default plan. */
  plan_id: z.string().regex(PLAN_ID_RE).nullable(),
  overrides: z.record(z.unknown()).default({}),
});

/** The "Fix with AI" prompt for a stored run, within what the caller's plan allows. */
function fixPromptFor(run: { host: string; result: unknown }, e: Entitlements, findings: number[]) {
  const parsed = parseScanResult(run.result);
  if (!parsed.success) return null;
  const score = scoreScan(parsed.data);
  const platform = typeof parsed.data.static.platform === "string" ? parsed.data.static.platform : null;
  return buildFixPrompt(parsed.data, score, findings, {
    site: run.host, platform, platformSteps: can(e, "fix_recipes_platform"), checklist: can(e, "fix_checklist"),
  });
}

/**
 * Agent Readiness routes (docs/agent-readiness/product-discovery.md §0.6):
 *  - runner protocol  /internal/readiness/runner/*  runner token (rk_…), never routed by nginx
 *  - admin            /internal/readiness/*         internal token, via admin-api (checked by the host)
 *  - merchant         /m/api/readiness/*            merchant session (checked by the host), own verified hosts only
 */
export function registerReadiness(app: FastifyInstance, deps: ReadinessDeps) {
  const { adapter } = deps;
  const sql = adapter.adminSql;
  const textStore = pgEvidenceStore;
  const storeFor = (storage: string) => (storage === "s3" ? deps.images : storage === "pg" ? textStore : null);
  /** The admin setting, switched off when there is nowhere to put screenshots. */
  const currentPolicy = async () => {
    const p = runnerEvidencePolicy(await readSettings(sql));
    return { ...p, enabled: p.enabled && deps.images !== null, storage: deps.images ? deps.images.kind : "none" };
  };

  for (const type of IMAGE_TYPES) {
    if (!app.hasContentTypeParser(type)) app.addContentTypeParser(type, { parseAs: "buffer" }, (_req, body, done) => done(null, body));
  }

  // ------------------------------------------------------------------ runner protocol

  const runnerTokenOf = async (request: FastifyRequest) => {
    const h = request.headers.authorization;
    const value = typeof h === "string" && h.startsWith("Bearer rk_") ? h.slice(7) : null;
    if (!value || value.length > 100) return null;
    const [row] = await sql<{ token_id: string; name: string }[]>`
      UPDATE readiness.runner_tokens SET last_used_at = now() WHERE token_hash = ${sha256(value)} AND revoked_at IS NULL RETURNING token_id, name`;
    return row ?? null;
  };
  app.addHook("onRequest", async (request, reply) => {
    if (!request.url.startsWith(RUNNER_PREFIX)) return;
    const token = await runnerTokenOf(request);
    if (!token) return reply.status(401).send({ error: { code: "unauthenticated", message: "A valid runner token (Authorization: Bearer rk_…) is required." } });
    (request as any).runnerToken = token;
  });
  const runnerToken = (r: FastifyRequest) => (r as any).runnerToken as { token_id: string; name: string };
  const openRun = async (runId: string) => {
    const [run] = await sql<any[]>`SELECT run_id, status, host, evidence_policy FROM readiness.runs WHERE run_id = ${runId}`;
    return run ?? null;
  };

  app.get(`${RUNNER_PREFIX}ping`, async (request, reply) => {
    const agents = await sql`SELECT agent_id, name, status, execution FROM readiness.agents ORDER BY agent_id`;
    return reply.send({ ok: true, token: runnerToken(request).name, evidence: await currentPolicy(), agents });
  });

  app.get(`${RUNNER_PREFIX}requests`, async (_request, reply) => {
    const rows = await sql`SELECT request_id, host, merchant_id IS NOT NULL AS merchant_site, agent_id, depth, note, requested_by, status, created_at
                           FROM readiness.requests WHERE status IN ('queued', 'running') ORDER BY created_at LIMIT 50`;
    return reply.send({ requests: rows });
  });

  app.post(`${RUNNER_PREFIX}runs`, async (request, reply) => {
    const p = openRunInput.safeParse(request.body ?? {});
    if (!p.success) return bad(reply, "Invalid run.", p.error.flatten());
    const i = p.data;
    const [agent] = await sql<{ status: string }[]>`SELECT status FROM readiness.agents WHERE agent_id = ${i.agent_id}`;
    if (!agent) return bad(reply, `Unknown agent ${i.agent_id}.`);
    if (agent.status !== "active") return bad(reply, `Agent ${i.agent_id} is ${agent.status}.`);
    const policy = await currentPolicy();
    const merchantId = await adapter.resolveMerchantForHost(i.site);
    const runId = randomId("rr_");
    await sql.begin(async (tx) => {
      await tx`INSERT INTO readiness.runs (run_id, host, merchant_id, agent_id, runner_kind, operator, runner_token_id, depth, request_id, evidence_policy)
               VALUES (${runId}, ${i.site}, ${merchantId}, ${i.agent_id}, ${i.runner_kind}, ${i.operator}, ${runnerToken(request).token_id}, ${i.depth}, ${i.request_id ?? null}, ${tx.json(policy as any)})`;
      if (i.request_id) await tx`UPDATE readiness.requests SET status = 'running' WHERE request_id = ${i.request_id} AND status = 'queued'`;
      await audit(tx, `runner:${runnerToken(request).name}`, "run.opened", merchantId, { run_id: runId, host: i.site });
    });
    return reply.status(201).send({ run_id: runId, host: i.site, merchant_visible: merchantId !== null, evidence: policy });
  });

  app.put<{ Params: { id: string; key: string } }>(`${RUNNER_PREFIX}runs/:id/evidence/:key`, { bodyLimit: 1_000_000 }, async (request, reply) => {
    const { id, key } = request.params;
    if (!RUN_ID_RE.test(id) || !EVIDENCE_KEY_RE.test(key)) return notFound(reply);
    const run = await openRun(id);
    if (!run) return notFound(reply);
    if (run.status !== "open") return conflict(reply, "The run is closed.");
    const policy = run.evidence_policy as ReturnType<typeof runnerEvidencePolicy>;
    const contentType = String(request.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
    const body = request.body;
    let kind: "image" | "text";
    let data: Buffer;
    let size: { width: number; height: number } | null = null;
    if ((IMAGE_TYPES as readonly string[]).includes(contentType)) {
      if (!policy.enabled || !deps.images) return reply.status(403).send({ error: { code: "evidence_disabled", message: "Image evidence is switched off in Admin → Readiness → Settings." } });
      if (!Buffer.isBuffer(body)) return bad(reply, "Send the image bytes as the request body.");
      data = body;
      const info = imageSize(data);
      if (!info || info.type !== (contentType as ImageType)) return bad(reply, "The body is not a valid image of the declared type.");
      if (info.width > policy.max_width) return reply.status(413).send({ error: { code: "image_too_large", message: `Images may be at most ${policy.max_width}px wide (setting: ${policy.resolution}); got ${info.width}px. Resize before upload.` } });
      if (data.length > policy.max_bytes) return reply.status(413).send({ error: { code: "image_too_large", message: `Images may be at most ${policy.max_bytes} bytes; got ${data.length}.` } });
      const [cnt] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM readiness.evidence WHERE run_id = ${id} AND kind = 'image'`;
      if ((cnt?.n ?? 0) >= policy.max_images) return reply.status(413).send({ error: { code: "too_many_images", message: `At most ${policy.max_images} images per run.` } });
      kind = "image";
      size = { width: info.width, height: info.height };
    } else if (contentType === "text/plain") {
      const s = typeof body === "string" ? body : "";
      data = Buffer.from(s, "utf8");
      if (!data.length) return bad(reply, "Empty text evidence.");
      if (data.length > MAX_TEXT_EVIDENCE_BYTES) return reply.status(413).send({ error: { code: "text_too_large", message: `Text evidence may be at most ${MAX_TEXT_EVIDENCE_BYTES} bytes.` } });
      kind = "text";
    } else {
      return reply.status(415).send({ error: { code: "unsupported_media_type", message: `Send ${IMAGE_TYPES.join(", ")} or text/plain.` } });
    }
    const evidenceId = randomId("ev_");
    try {
      await sql.begin(async (tx) => {
        const store = kind === "image" ? deps.images! : textStore;
        // Row first (the blob row references it; the S3 object is written last, so a failed insert leaves nothing behind).
        await tx`INSERT INTO readiness.evidence (evidence_id, run_id, key, kind, content_type, bytes, width, height, storage)
                 VALUES (${evidenceId}, ${id}, ${key}, ${kind}, ${contentType}, ${data.length}, ${size?.width ?? null}, ${size?.height ?? null}, ${store.kind})`;
        const stored = await store.put({ tx, evidenceId, merchantId: null, key, data, contentType });
        await tx`UPDATE readiness.evidence SET storage_key = ${stored.storageKey}, storage_version = ${stored.version} WHERE evidence_id = ${evidenceId}`;
      });
    } catch (e: any) {
      if (e?.code === "23505") return conflict(reply, `Evidence ${key} was already uploaded for this run.`);
      throw e;
    }
    return reply.status(201).send({ evidence_id: evidenceId, key, kind, bytes: data.length, ...(size ?? {}) });
  });

  app.put<{ Params: { id: string } }>(`${RUNNER_PREFIX}runs/:id/result`, { bodyLimit: 2_000_000 }, async (request, reply) => {
    const { id } = request.params;
    if (!RUN_ID_RE.test(id)) return notFound(reply);
    const run = await openRun(id);
    if (!run) return notFound(reply);
    if (run.status === "failed") return conflict(reply, "The run was marked failed.");
    const p = parseScanResult(request.body);
    if (!p.success) return bad(reply, "The result does not match ScanResult v1.", p.error.flatten());
    const result = p.data;
    if (result.site !== run.host) return bad(reply, `The result is for ${result.site} but the run was opened for ${run.host}.`);
    const keys = new Set((await sql<{ key: string }[]>`SELECT key FROM readiness.evidence WHERE run_id = ${id}`).map((r) => r.key));
    const missing = [...result.findings.flatMap((f) => f.evidence), ...result.journeys.flatMap((j) => j.evidence)].filter((k) => !keys.has(k));
    if (missing.length) return bad(reply, `Evidence referenced but not uploaded: ${[...new Set(missing)].slice(0, 10).join(", ")}.`);
    // The server's score, never the runner's.
    const score = scoreScan(result);
    const merchantId = await adapter.resolveMerchantForHost(result.site);
    await sql.begin(async (tx) => {
      await saveResult(tx, id, merchantId, result, score);
      await audit(tx, `runner:${runnerToken(request).name}`, run.status === "completed" ? "run.result_replaced" : "run.completed", merchantId, { run_id: id, overall: score.overall });
    });
    return reply.send({ run_id: id, merchant_visible: merchantId !== null, score });
  });

  app.post<{ Params: { id: string } }>(`${RUNNER_PREFIX}runs/:id/fail`, async (request, reply) => {
    const { id } = request.params;
    if (!RUN_ID_RE.test(id)) return notFound(reply);
    const error = String((request.body as { error?: unknown } | undefined)?.error ?? "").slice(0, 1000) || "unspecified";
    const r = await sql`UPDATE readiness.runs SET status = 'failed', error = ${error}, completed_at = now() WHERE run_id = ${id} AND status = 'open' RETURNING 1`;
    if (!r.length) return conflict(reply, "Only an open run can be marked failed.");
    return reply.send({ run_id: id, status: "failed" });
  });

  // ------------------------------------------------------------------ admin (internal token, via admin-api)

  const A = "/internal/readiness";
  const adminActor = (r: FastifyRequest) => `admin:${adapter.adminName(r)}`;

  app.get(`${A}/sites`, async (_request, reply) => {
    const sites = await latestPerHost(sql);
    return reply.send({ sites });
  });

  app.get(`${A}/runs`, async (request, reply) => {
    const q = request.query as Record<string, string>;
    const host = q.host && HOST_RE.test(q.host) ? q.host : null;
    const merchantId = q.merchant_id && /^mer_[0-9A-HJKMNP-TV-Z]{8}$/.test(q.merchant_id) ? q.merchant_id : null;
    const limit = Math.min(Math.max(Number(q.limit) || 100, 1), 500);
    const runs = await sql`
      SELECT ${RUN_LIST_COLUMNS(sql)} FROM readiness.runs
      WHERE true ${host ? sql`AND host = ${host}` : sql``} ${merchantId ? sql`AND merchant_id = ${merchantId}` : sql``}
      ORDER BY created_at DESC LIMIT ${limit}`;
    return reply.send({ runs });
  });

  app.get<{ Params: { id: string } }>(`${A}/runs/:id`, async (request, reply) => {
    if (!RUN_ID_RE.test(request.params.id)) return notFound(reply);
    const detail = await runDetail(sql, request.params.id);
    return detail ? reply.send({ ...detail, entitlements: ADMIN_ENTITLEMENTS }) : notFound(reply);
  });

  app.post<{ Params: { id: string } }>(`${A}/runs/:id/fix-prompt`, async (request, reply) => {
    if (!RUN_ID_RE.test(request.params.id)) return notFound(reply);
    const p = fixPromptInput.safeParse(request.body ?? {});
    if (!p.success) return bad(reply, "Say which fixes to include.", p.error.flatten());
    const [run] = await sql<any[]>`SELECT run_id, host, merchant_id, result FROM readiness.runs WHERE run_id = ${request.params.id} AND status = 'completed'`;
    if (!run) return notFound(reply);
    const out = fixPromptFor(run, ADMIN_ENTITLEMENTS, p.data.findings);
    if (!out) return conflict(reply, "This run's stored result can't be read.");
    if (p.data.event !== "preview") await audit(sql, adminActor(request), `fix_prompt.${p.data.event}`, run.merchant_id, { run_id: run.run_id, findings: p.data.findings, counts: out.counts });
    return reply.send(out);
  });

  // Plans: what each plan switches on or limits (everything is free in the beta). Superadmin-only changes, via admin-api.
  app.get(`${A}/plans`, async (_request, reply) => {
    const plans = await sql`SELECT plan_id, name, limits, is_default, created_at FROM readiness.plans ORDER BY is_default DESC, plan_id`;
    const entitlements = await sql`SELECT merchant_id, plan_id, overrides, updated_at, updated_by FROM readiness.entitlements ORDER BY updated_at DESC`;
    return reply.send({ features: FEATURES, plans, entitlements });
  });
  app.post(`${A}/plans`, async (request, reply) => {
    const p = planInput.safeParse(request.body ?? {});
    if (!p.success) return bad(reply, "Invalid plan.", p.error.flatten());
    const problems = validateLimits(p.data.limits);
    if (problems.length) return bad(reply, problems.join("; "));
    await sql.begin(async (tx) => {
      await tx`INSERT INTO readiness.plans (plan_id, name, limits) VALUES (${p.data.plan_id}, ${p.data.name}, ${tx.json(p.data.limits as any)})
               ON CONFLICT (plan_id) DO UPDATE SET name = EXCLUDED.name, limits = EXCLUDED.limits`;
      if (p.data.make_default) {
        await tx`UPDATE readiness.plans SET is_default = false WHERE is_default AND plan_id <> ${p.data.plan_id}`;
        await tx`UPDATE readiness.plans SET is_default = true WHERE plan_id = ${p.data.plan_id}`;
      }
      await audit(tx, adminActor(request), "plan.saved", null, p.data);
    });
    const [plan] = await sql`SELECT plan_id, name, limits, is_default, created_at FROM readiness.plans WHERE plan_id = ${p.data.plan_id}`;
    return reply.send({ plan });
  });
  app.post(`${A}/entitlements`, async (request, reply) => {
    const p = entitlementInput.safeParse(request.body ?? {});
    if (!p.success) return bad(reply, "Invalid merchant plan.", p.error.flatten());
    const problems = validateLimits(p.data.overrides);
    if (problems.length) return bad(reply, problems.join("; "));
    const d = p.data;
    const out = await sql.begin(async (tx) => {
      if (d.plan_id === null && Object.keys(d.overrides).length === 0) {
        await tx`DELETE FROM readiness.entitlements WHERE merchant_id = ${d.merchant_id}`;
        await audit(tx, adminActor(request), "entitlement.reset", d.merchant_id, {});
        return { entitlement: null };
      }
      const [plan] = d.plan_id
        ? await tx<any[]>`SELECT plan_id FROM readiness.plans WHERE plan_id = ${d.plan_id}`
        : await tx<any[]>`SELECT plan_id FROM readiness.plans WHERE is_default`;
      if (!plan) return { missing: true };
      const [row] = await tx`
        INSERT INTO readiness.entitlements (merchant_id, plan_id, overrides, updated_at, updated_by)
        VALUES (${d.merchant_id}, ${plan.plan_id}, ${tx.json(d.overrides as any)}, now(), ${adapter.adminName(request)})
        ON CONFLICT (merchant_id) DO UPDATE SET plan_id = EXCLUDED.plan_id, overrides = EXCLUDED.overrides, updated_at = now(), updated_by = EXCLUDED.updated_by
        RETURNING merchant_id, plan_id, overrides, updated_at, updated_by`;
      await audit(tx, adminActor(request), "entitlement.saved", d.merchant_id, { plan_id: plan.plan_id, overrides: d.overrides });
      return { entitlement: row };
    });
    if ("missing" in out) return bad(reply, "No such plan.");
    return reply.send(out);
  });

  // After a rubric change: recompute every stored run's score from its submission.
  app.post(`${A}/rescore`, async (request, reply) => {
    const out = await rescoreAll(sql);
    await audit(sql, adminActor(request), "runs.rescored", null, { rubric_version: out.rubric_version, rescored: out.rescored, skipped: out.skipped, changed: out.changes.length });
    return reply.send(out);
  });

  const sendEvidence = async (reply: FastifyReply, row: any, fetchSql: any) => {
    const store = storeFor(row.storage);
    if (!store) return notFound(reply);
    const data = await store.get({ sql: fetchSql, evidenceId: row.evidence_id, storageKey: row.storage_key });
    if (!data) return notFound(reply);
    return reply
      .header("Cache-Control", "private, max-age=300")
      .header("Content-Security-Policy", "default-src 'none'")
      .type(row.kind === "text" ? "text/plain; charset=utf-8" : row.content_type)
      .send(data);
  };
  app.get<{ Params: { id: string } }>(`${A}/evidence/:id`, async (request, reply) => {
    if (!EVIDENCE_ID_RE.test(request.params.id)) return notFound(reply);
    const [row] = await sql`SELECT evidence_id, kind, content_type, storage, storage_key FROM readiness.evidence WHERE evidence_id = ${request.params.id}`;
    return row ? sendEvidence(reply, row, sql) : notFound(reply);
  });

  app.get(`${A}/settings`, async (_request, reply) => {
    const s = await readSettings(sql);
    return reply.send({ settings: s, resolutions: RESOLUTIONS, store: deps.images ? deps.images.kind : "none" });
  });
  app.post(`${A}/settings`, async (request, reply) => {
    const p = settingsInput.safeParse(request.body ?? {});
    if (!p.success) return bad(reply, "Invalid settings.", p.error.flatten());
    const s = p.data;
    await sql.begin(async (tx) => {
      await tx`UPDATE readiness.settings SET evidence_enabled = ${s.enabled}, evidence_resolution = ${s.resolution}, evidence_failures_only = ${s.failures_only},
               updated_at = now(), updated_by = ${adapter.adminName(request)} WHERE id`;
      await audit(tx, adminActor(request), "settings.evidence", null, s);
    });
    return reply.send({ settings: await readSettings(sql), resolutions: RESOLUTIONS, store: deps.images ? deps.images.kind : "none" });
  });

  // Screenshot storage: totals, and deletion to save space. Deleting removes the S3 object version for good.
  app.get(`${A}/storage`, async (_request, reply) => reply.send({ ...(await storageSummary(sql)), store: deps.images ? deps.images.kind : "none" }));

  app.post(`${A}/evidence/delete`, async (request, reply) => {
    const p = deleteInput.safeParse(request.body ?? {});
    if (!p.success) return bad(reply, "Say which screenshots to delete: evidence_ids, run_id, host, or all.", p.error.flatten());
    const d = p.data;
    if (d.all && d.confirm !== DELETE_ALL_PHRASE) return bad(reply, `To delete every screenshot, send confirm: "${DELETE_ALL_PHRASE}".`);
    const rows = await sql<any[]>`
      SELECT evidence_id, run_id, merchant_id, storage, storage_key, storage_version, bytes FROM readiness.evidence
      WHERE kind = 'image'
        ${d.all ? sql`` : d.evidence_ids ? sql`AND evidence_id IN ${sql(d.evidence_ids)}` : d.run_id ? sql`AND run_id = ${d.run_id}` : sql`AND run_id IN (SELECT run_id FROM readiness.runs WHERE host = ${d.host!})`}`;
    const out = await deleteImages(sql, storeFor, rows);
    await audit(sql, adminActor(request), d.all ? "evidence.deleted_all" : "evidence.deleted", null, { scope: d.all ? "all" : d.evidence_ids ? "selected" : d.run_id ? `run ${d.run_id}` : `host ${d.host}`, ...out });
    return reply.send(out);
  });

  app.get(`${A}/agents`, async (_request, reply) => {
    const agents = await sql`SELECT agent_id, name, kind, mode, execution, status, note FROM readiness.agents ORDER BY status, agent_id`;
    const plans = await sql`SELECT plan_id, name, limits, is_default FROM readiness.plans ORDER BY plan_id`;
    return reply.send({ agents, plans });
  });

  app.get(`${A}/runner-tokens`, async (_request, reply) => {
    const tokens = await sql`SELECT token_id, name, display, created_by, created_at, last_used_at, revoked_at FROM readiness.runner_tokens ORDER BY created_at DESC`;
    return reply.send({ tokens });
  });
  app.post(`${A}/runner-tokens`, async (request, reply) => {
    const name = String((request.body as { name?: unknown } | undefined)?.name ?? "").trim().slice(0, 80);
    if (!name) return bad(reply, "Give the token a name, e.g. \"claude-code on Yoav's Mac\".");
    const t = newRunnerToken();
    const [row] = await sql.begin(async (tx) => {
      const r = await tx`INSERT INTO readiness.runner_tokens (name, token_hash, display, created_by) VALUES (${name}, ${t.hash}, ${t.display}, ${adapter.adminName(request)})
                         RETURNING token_id, name, display, created_at`;
      await audit(tx, adminActor(request), "runner_token.created", null, { name });
      return r;
    });
    return reply.status(201).send({ token: row, value: t.value });
  });
  app.post<{ Params: { id: string } }>(`${A}/runner-tokens/:id/revoke`, async (request, reply) => {
    if (!z.string().uuid().safeParse(request.params.id).success) return notFound(reply);
    const r = await sql`UPDATE readiness.runner_tokens SET revoked_at = now() WHERE token_id = ${request.params.id} AND revoked_at IS NULL RETURNING name`;
    if (!r.length) return notFound(reply);
    await audit(sql, adminActor(request), "runner_token.revoked", null, { name: r[0]!.name });
    return reply.send({ ok: true });
  });

  app.get(`${A}/requests`, async (_request, reply) => {
    const requests = await sql`SELECT request_id, host, merchant_id, agent_id, depth, note, requested_by, status, run_id, created_at FROM readiness.requests ORDER BY created_at DESC LIMIT 200`;
    return reply.send({ requests });
  });
  app.post(`${A}/requests`, async (request, reply) => {
    const p = requestInput.safeParse(request.body ?? {});
    if (!p.success) return bad(reply, "Invalid request.", p.error.flatten());
    const merchantId = await adapter.resolveMerchantForHost(p.data.host);
    const [row] = await sql`INSERT INTO readiness.requests (host, merchant_id, agent_id, depth, note, requested_by)
                            VALUES (${p.data.host}, ${merchantId}, ${p.data.agent_id}, ${p.data.depth}, ${p.data.note ?? null}, ${adminActor(request)}) RETURNING *`;
    await audit(sql, adminActor(request), "request.created", merchantId, { host: p.data.host });
    return reply.status(201).send({ request: row });
  });
  app.post<{ Params: { id: string } }>(`${A}/requests/:id/cancel`, async (request, reply) => {
    if (!z.string().uuid().safeParse(request.params.id).success) return notFound(reply);
    const r = await sql`UPDATE readiness.requests SET status = 'cancelled' WHERE request_id = ${request.params.id} AND status IN ('queued', 'running') RETURNING 1`;
    return r.length ? reply.send({ ok: true }) : conflict(reply, "Only a queued or running request can be cancelled.");
  });

  // ------------------------------------------------------------------ merchant (/m/api, own verified hosts only)

  const M = "/m/api/readiness";
  const session = (r: FastifyRequest) => adapter.merchantSession(r);
  const scoped = <T>(r: FastifyRequest, fn: (tx: Tx, merchantId: string) => Promise<T>) => {
    const s = session(r)!;
    return adapter.withMerchant(s.merchantId, (tx) => fn(tx, s.merchantId));
  };
  const monthStart = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); };

  app.get(`${M}/overview`, async (request, reply) => {
    if (!session(request)) return reply.status(401).send({ error: { code: "unauthenticated", message: "Sign in required" } });
    const hosts = await adapter.merchantHosts(session(request)!.merchantId);
    const out = await scoped(request, async (tx, merchantId) => {
      const sites = await latestPerHost(tx, { merchantId });
      const requests = await tx`SELECT request_id, host, agent_id, depth, status, run_id, created_at FROM readiness.requests ORDER BY created_at DESC LIMIT 20`;
      const { plan, entitlements } = await entitlementsFor(tx, merchantId);
      const [usage] = await tx<{ used: number }[]>`SELECT count(*)::int AS used FROM readiness.requests WHERE created_at >= ${monthStart()} AND status <> 'cancelled'`;
      const used = usage?.used ?? 0;
      return { sites, requests, entitlements, plan: plan ? { ...plan, limits: entitlements, used_this_month: used } : null };
    });
    const storage = await scoped(request, (tx) => storageSummary(tx));
    return reply.send({ verified_hosts: hosts, ...out, storage: storage.total });
  });

  app.get(`${M}/runs`, async (request, reply) => {
    const runs = await scoped(request, (tx) => tx`SELECT ${RUN_LIST_COLUMNS(tx)} FROM readiness.runs WHERE status = 'completed' ORDER BY completed_at DESC LIMIT 200`);
    return reply.send({ runs });
  });

  app.get<{ Params: { id: string } }>(`${M}/runs/:id`, async (request, reply) => {
    if (!RUN_ID_RE.test(request.params.id)) return notFound(reply);
    const out = await scoped(request, async (tx, merchantId) => ({ detail: await runDetail(tx, request.params.id), ...(await entitlementsFor(tx, merchantId)) }));
    if (!out.detail || out.detail.run.status !== "completed") return notFound(reply);
    // Who ran it internally (operator, token) stays internal.
    const { operator, ...run } = out.detail.run;
    return reply.send({ ...out.detail, run, entitlements: out.entitlements });
  });

  app.post<{ Params: { id: string } }>(`${M}/runs/:id/fix-prompt`, async (request, reply) => {
    const s = session(request);
    if (!s) return reply.status(401).send({ error: { code: "unauthenticated", message: "Sign in required" } });
    if (!RUN_ID_RE.test(request.params.id)) return notFound(reply);
    const p = fixPromptInput.safeParse(request.body ?? {});
    if (!p.success) return bad(reply, "Say which fixes to include.", p.error.flatten());
    const res = await scoped(request, async (tx, merchantId) => {
      const { entitlements } = await entitlementsFor(tx, merchantId);
      if (!can(entitlements, "fix_with_ai")) return { forbidden: "Fix with AI isn't included in your plan." };
      const max = limitOf(entitlements, "fix_max_selected");
      if (max !== null && new Set(p.data.findings).size > max) return { forbidden: `Your plan includes up to ${max} fixes per prompt.` };
      const [run] = await tx<any[]>`SELECT run_id, host, result FROM readiness.runs WHERE run_id = ${request.params.id} AND status = 'completed'`;
      if (!run) return { notFound: true };
      const out = fixPromptFor(run, entitlements, p.data.findings);
      if (!out) return { unreadable: true };
      if (p.data.event !== "preview") await audit(tx, `user:${s.email}`, `fix_prompt.${p.data.event}`, merchantId, { run_id: run.run_id, findings: p.data.findings, counts: out.counts });
      return { out };
    });
    if ("forbidden" in res) return reply.status(403).send({ error: { code: "plan_limit", message: res.forbidden } });
    if ("notFound" in res) return notFound(reply);
    if ("unreadable" in res) return conflict(reply, "This run's stored result can't be read.");
    return reply.send(res.out);
  });

  app.get<{ Params: { id: string } }>(`${M}/evidence/:id`, async (request, reply) => {
    if (!EVIDENCE_ID_RE.test(request.params.id)) return notFound(reply);
    return scoped(request, async (tx) => {
      const [row] = await tx`SELECT evidence_id, kind, content_type, storage, storage_key FROM readiness.evidence WHERE evidence_id = ${request.params.id}`;
      return row ? sendEvidence(reply, row, tx) : notFound(reply);
    });
  });

  app.post(`${M}/evidence/delete`, async (request, reply) => {
    const s = session(request)!;
    if (s.role === "analyst") return reply.status(403).send({ error: { code: "forbidden", message: "Needs the developer role." } });
    const p = deleteInput.safeParse(request.body ?? {});
    if (!p.success || p.data.host) return bad(reply, "Say which screenshots to delete: evidence_ids, run_id, or all.");
    const d = p.data;
    // Row-level security picks the merchant's own screenshots; the bytes are then removed with the module's role.
    const rows = await scoped(request, (tx) => tx<any[]>`
      SELECT evidence_id, run_id, merchant_id, storage, storage_key, storage_version, bytes FROM readiness.evidence
      WHERE kind = 'image' ${d.all ? tx`` : d.evidence_ids ? tx`AND evidence_id IN ${tx(d.evidence_ids)}` : tx`AND run_id = ${d.run_id!}`}`);
    const out = await deleteImages(sql, storeFor, rows);
    await audit(sql, `user:${s.email}`, d.all ? "evidence.deleted_all" : "evidence.deleted", s.merchantId, { scope: d.all ? "all" : d.evidence_ids ? "selected" : `run ${d.run_id}`, ...out });
    return reply.send(out);
  });

  app.post(`${M}/requests`, async (request, reply) => {
    const s = session(request)!;
    if (s.role === "analyst") return reply.status(403).send({ error: { code: "forbidden", message: "Needs the developer role." } });
    const p = requestInput.safeParse(request.body ?? {});
    if (!p.success) return bad(reply, "Invalid request.", p.error.flatten());
    const hosts = await adapter.merchantHosts(s.merchantId);
    const ok = hosts.some((h) => h === p.data.host || `www.${h}` === p.data.host || h === `www.${p.data.host}`);
    if (!ok) return bad(reply, "You can request scans of your verified domains only. Verify a domain in Settings → Domains first.");
    const out = await scoped(request, async (tx, merchantId) => {
      const { entitlements: limits } = await entitlementsFor(tx, merchantId);
      const [usage] = await tx<{ used: number }[]>`SELECT count(*)::int AS used FROM readiness.requests WHERE created_at >= ${monthStart()} AND status <> 'cancelled'`;
      const used = usage?.used ?? 0;
      if (typeof limits.scan_requests_per_month === "number" && used >= limits.scan_requests_per_month) return { limited: limits.scan_requests_per_month as number };
      if (Array.isArray(limits.agents) && !limits.agents.includes(p.data.agent_id)) return { agentNotAllowed: true };
      const [open] = await tx`SELECT 1 FROM readiness.requests WHERE host = ${p.data.host} AND status IN ('queued', 'running')`;
      if (open) return { duplicate: true };
      const [row] = await tx`INSERT INTO readiness.requests (host, merchant_id, agent_id, depth, note, requested_by)
                             VALUES (${p.data.host}, ${merchantId}, ${p.data.agent_id}, ${p.data.depth}, ${p.data.note ?? null}, ${`user:${s.email}`})
                             RETURNING request_id, host, agent_id, depth, status, created_at`;
      await audit(tx, `user:${s.email}`, "request.created", merchantId, { host: p.data.host });
      return { row };
    });
    if ("limited" in out) return reply.status(429).send({ error: { code: "plan_limit", message: `Your plan allows ${out.limited} scan requests a month.` } });
    if ("agentNotAllowed" in out) return reply.status(403).send({ error: { code: "plan_limit", message: "Your plan doesn't include that agent." } });
    if ("duplicate" in out) return conflict(reply, "A scan of this site is already queued.");
    return reply.status(201).send({ request: out.row });
  });
}
