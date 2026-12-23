import { createHash, randomBytes } from "node:crypto";
import {
  CAPS, CATEGORIES, GROUPS, JOURNEY_EVIDENCE, fixList, LEVEL_NAMES, RUBRIC_VERSION, WEIGHTS, parseScanResult, resolveEntitlements, scoreScan, weightFamily, DEFAULT_EVIDENCE,
  type Entitlements, type EvidenceSettings, type Resolution, type ScanResult, type Score,
} from "@honeypot/readiness-core";
import type { Sql, Tx } from "./adapter.js";
import type { EvidenceStore } from "./evidenceStore.js";

const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
export function randomId(prefix: string, n = 20) {
  const bytes = randomBytes(n);
  let s = "";
  for (const b of bytes) s += ALNUM[b % ALNUM.length];
  return `${prefix}${s}`;
}
export const RUN_ID_RE = /^rr_[A-Za-z0-9]{20}$/;
export const EVIDENCE_ID_RE = /^ev_[A-Za-z0-9]{20}$/;
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export function newRunnerToken() {
  const value = randomId("rk_", 40);
  return { value, hash: sha256(value), display: `${value.slice(0, 7)}…${value.slice(-4)}` };
}

export async function readSettings(sql: Sql | Tx): Promise<EvidenceSettings & { updated_at: string | null; updated_by: string | null }> {
  const [row] = await sql<any[]>`SELECT evidence_enabled, evidence_resolution, evidence_failures_only, updated_at, updated_by FROM readiness.settings WHERE id`;
  if (!row) return { ...DEFAULT_EVIDENCE, updated_at: null, updated_by: null };
  return { enabled: row.evidence_enabled, resolution: row.evidence_resolution as Resolution, failures_only: row.evidence_failures_only, updated_at: row.updated_at, updated_by: row.updated_by };
}

export const audit = (tx: Sql | Tx, actor: string, action: string, merchantId: string | null, detail: object = {}) =>
  tx`INSERT INTO readiness.audit (actor, action, merchant_id, detail) VALUES (${actor}, ${action}, ${merchantId}, ${tx.json(detail as any)})`;

/** Hosts a run on `host` is visible for: the host itself and its www./bare twin. */
export function hostTwins(host: string): string[] {
  return host.startsWith("www.") ? [host, host.slice(4)] : [host, `www.${host}`];
}

export async function saveResult(tx: Tx, runId: string, merchantId: string | null, result: ScanResult, score: Score) {
  await tx`
    UPDATE readiness.runs SET
      status = 'completed', completed_at = now(), archetype = ${result.archetype}, beta = ${result.beta},
      rubric_version = ${score.rubric_version}, overall = ${score.overall}, web_level = ${score.web_level},
      protocol_level = ${score.protocol_level}, confidence = ${score.confidence}, coverage = ${score.coverage},
      score = ${tx.json(score as any)}, result = ${tx.json(result as any)}, merchant_id = ${merchantId}, error = NULL
    WHERE run_id = ${runId}`;
  await tx`DELETE FROM readiness.findings WHERE run_id = ${runId}`;
  for (const f of result.findings) {
    await tx`
      INSERT INTO readiness.findings (run_id, merchant_id, check_id, category, severity, result, door, url, test_performed, expected, actual, impact, recommendation, confidence, conversion_lever, evidence)
      VALUES (${runId}, ${merchantId}, ${f.check_id}, ${f.category}, ${f.severity}, ${f.result}, ${f.door ?? null}, ${f.url}, ${f.test_performed}, ${f.expected},
              ${f.actual}, ${f.impact}, ${f.recommendation}, ${f.confidence}, ${f.conversion_lever ?? null}, ${f.evidence})`;
  }
  await tx`UPDATE readiness.evidence SET merchant_id = ${merchantId} WHERE run_id = ${runId}`;
  await tx`UPDATE readiness.evidence_blobs SET merchant_id = ${merchantId} WHERE evidence_id IN (SELECT evidence_id FROM readiness.evidence WHERE run_id = ${runId})`;
  await tx`UPDATE readiness.requests SET status = 'done', run_id = ${runId}
           WHERE request_id = (SELECT request_id FROM readiness.runs WHERE run_id = ${runId}) AND status IN ('queued', 'running')`;
}

export const RUN_LIST_COLUMNS = (sql: Sql | Tx) =>
  sql`run_id, host, merchant_id, status, agent_id, runner_kind, operator, depth, archetype, beta, rubric_version, overall, web_level, protocol_level, confidence, coverage, created_at, completed_at, error,
      (score->'found'->>'score')::int AS found, (score->'bought'->>'score')::int AS bought,
      COALESCE(jsonb_array_length(result->'findings'), 0) AS findings, (score->'counts'->>'critical')::int AS critical, result->>'summary' AS summary`;

export async function runDetail(sql: Sql | Tx, runId: string) {
  const [run] = await sql<any[]>`SELECT * FROM readiness.runs WHERE run_id = ${runId}`;
  if (!run) return null;
  const evidence = await sql`SELECT evidence_id, key, kind, content_type, bytes, width, height, created_at FROM readiness.evidence WHERE run_id = ${runId} ORDER BY created_at`;
  const { runner_token_id, evidence_policy, ...rest } = run;
  // Runs scored before the breakdown existed: recompute it from the stored result. Same rubric → same numbers.
  const parsed = rest.result ? parseScanResult(rest.result) : null;
  if (parsed?.success && rest.score && (!rest.score.gains || !("found" in rest.score)) && rest.rubric_version === RUBRIC_VERSION) {
    rest.score = scoreScan(parsed.data);
  }
  // The gaps "Fix with AI" offers, ranked; the prompt itself is built on request (fix-prompt), within the plan.
  const fixes = parsed?.success && rest.score ? fixList(parsed.data, rest.score) : [];
  return { run: rest, evidence, rubric: rubricFor(rest.archetype), fixes };
}

/**
 * Re-scores every completed run with the current rubric (after a rubric change), from the stored submission.
 * Runs whose stored submission no longer parses are left alone and counted.
 */
export async function rescoreAll(sql: Sql) {
  const runs = await sql<{ run_id: string; overall: number | null; result: unknown }[]>`SELECT run_id, overall, result FROM readiness.runs WHERE status = 'completed' AND result IS NOT NULL`;
  let rescored = 0;
  let skipped = 0;
  const changes: Array<{ run_id: string; before: number | null; after: number | null }> = [];
  for (const r of runs) {
    const parsed = parseScanResult(r.result);
    if (!parsed.success) { skipped++; continue; }
    const score = scoreScan(parsed.data);
    await sql`
      UPDATE readiness.runs SET rubric_version = ${score.rubric_version}, overall = ${score.overall}, web_level = ${score.web_level},
        protocol_level = ${score.protocol_level}, confidence = ${score.confidence}, coverage = ${score.coverage}, score = ${sql.json(score as any)}
      WHERE run_id = ${r.run_id}`;
    rescored++;
    if (score.overall !== r.overall) changes.push({ run_id: r.run_id, before: r.overall, after: score.overall });
  }
  return { rubric_version: RUBRIC_VERSION, rescored, skipped, changes };
}

/** What a merchant's plan allows: feature defaults, then the plan, then their overrides. */
export async function entitlementsFor(tx: Sql | Tx, merchantId: string): Promise<{ plan: { plan_id: string; name: string } | null; entitlements: Entitlements }> {
  const [ent] = await tx<any[]>`SELECT plan_id, overrides FROM readiness.entitlements WHERE merchant_id = ${merchantId}`;
  const [plan] = ent
    ? await tx<any[]>`SELECT plan_id, name, limits FROM readiness.plans WHERE plan_id = ${ent.plan_id}`
    : await tx<any[]>`SELECT plan_id, name, limits FROM readiness.plans WHERE is_default`;
  return { plan: plan ? { plan_id: plan.plan_id, name: plan.name } : null, entitlements: resolveEntitlements(plan?.limits, ent?.overrides) };
}

/** Latest completed run per host, newest first (the "sites" view). */
export async function latestPerHost(sql: Sql | Tx, opts: { merchantId?: string | null; limit?: number } = {}) {
  return sql`
    SELECT DISTINCT ON (host) ${RUN_LIST_COLUMNS(sql)},
      (SELECT count(*)::int FROM readiness.runs r2 WHERE r2.host = r.host AND r2.status = 'completed') AS runs
    FROM readiness.runs r
    WHERE status = 'completed' ${opts.merchantId ? sql`AND merchant_id = ${opts.merchantId}` : sql``}
    ORDER BY host, completed_at DESC
    LIMIT ${opts.limit ?? 500}`;
}

/** Screenshots stored, overall and per site (merchant scope when run inside withMerchant). */
export async function storageSummary(sql: Sql | Tx) {
  const [total] = await sql<{ images: number; bytes: number }[]>`
    SELECT count(*)::int AS images, COALESCE(sum(bytes), 0)::bigint::float8 AS bytes FROM readiness.evidence WHERE kind = 'image'`;
  const sites = await sql<{ host: string; images: number; bytes: number; runs: number }[]>`
    SELECT r.host, count(*)::int AS images, sum(e.bytes)::bigint::float8 AS bytes, count(DISTINCT e.run_id)::int AS runs
    FROM readiness.evidence e JOIN readiness.runs r USING (run_id) WHERE e.kind = 'image'
    GROUP BY r.host ORDER BY sum(e.bytes) DESC LIMIT 200`;
  return { total: total ?? { images: 0, bytes: 0 }, sites };
}

/**
 * Deletes screenshots: the stored bytes first (S3 object versions, for good), then the rows of those that went.
 * Rows whose bytes could not be removed are kept, so nothing is orphaned and a retry can finish the job.
 */
export async function deleteImages(
  sql: Sql,
  storeFor: (storage: string) => EvidenceStore | null,
  rows: Array<{ evidence_id: string; storage: string; storage_key: string | null; storage_version: string | null; bytes: number }>,
) {
  const failed = new Set<string>();
  for (const storage of new Set(rows.map((r) => r.storage))) {
    const group = rows.filter((r) => r.storage === storage);
    const store = storeFor(storage);
    if (!store) { group.forEach((r) => failed.add(r.evidence_id)); continue; }
    const bad = await store.remove({ sql, items: group.map((r) => ({ evidenceId: r.evidence_id, storageKey: r.storage_key, version: r.storage_version })) });
    bad.forEach((id) => failed.add(id));
  }
  const gone = rows.filter((r) => !failed.has(r.evidence_id));
  for (let i = 0; i < gone.length; i += 1000) {
    await sql`DELETE FROM readiness.evidence WHERE evidence_id IN ${sql(gone.slice(i, i + 1000).map((r) => r.evidence_id))}`;
  }
  return { deleted: gone.length, bytes_freed: gone.reduce((n, r) => n + Number(r.bytes), 0), failed: failed.size };
}

/** The rubric a report was scored with, in words, so the dashboard can explain every number. */
export function rubricFor(archetype: string | null) {
  const family = weightFamily(archetype ?? "commerce");
  return {
    version: RUBRIC_VERSION,
    family,
    categories: CATEGORIES.map((c) => ({ ...c, weight: WEIGHTS[family][c.id] ?? 0 })),
    groups: family === "commerce" ? GROUPS : [],
    caps: CAPS,
    levels: LEVEL_NAMES,
    journey_evidence: JOURNEY_EVIDENCE,
  };
}
