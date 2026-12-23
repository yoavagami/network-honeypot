import { createHash, randomBytes } from "node:crypto";
import { DEFAULT_EVIDENCE, type EvidenceSettings, type Resolution, type ScanResult, type Score } from "@honeypot/readiness-core";
import type { Sql, Tx } from "./adapter.js";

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
      COALESCE(jsonb_array_length(result->'findings'), 0) AS findings, (score->'counts'->>'critical')::int AS critical, result->>'summary' AS summary`;

export async function runDetail(sql: Sql | Tx, runId: string) {
  const [run] = await sql<any[]>`SELECT * FROM readiness.runs WHERE run_id = ${runId}`;
  if (!run) return null;
  const evidence = await sql`SELECT evidence_id, key, kind, content_type, bytes, width, height, created_at FROM readiness.evidence WHERE run_id = ${runId} ORDER BY created_at`;
  const { runner_token_id, evidence_policy, ...rest } = run;
  return { run: rest, evidence };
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
