import { ml } from "./ml/runtime.js";
import { z } from "zod";
import { LAB_LINK_MAX_TTL_S, merchantLabLabel, signLabToken } from "@honeypot/detection";
import type { MerchantTx } from "@honeypot/merchant-db";
import { randomString } from "./ids.js";
import { listVisits } from "./queries.js";

/**
 * Merchant test runs (table merchant_lab_runs). A run is a signed link to a page on the merchant's
 * own site: whoever opens it (an AI agent, or a person for a manual run) is labelled with the run
 * until the link expires or the run is closed. The tag carries the label on every beacon, and the
 * order at Pay joins the same visit through the tag's session token, so the run's visits, orders
 * and outcomes are known ground truth.
 *
 * Created from the merchant dashboard (owner/developer) or by a uHoney admin for that merchant; both
 * the merchant and uHoney admins see every run of the merchant. `created_by_kind` keeps who made it,
 * so it can later be decided which runs are used for training.
 */

export const LAB_RUN_AGENTS = ["claude_in_chrome", "comet", "chatgpt_agent", "gemini", "operator", "other"] as const;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const NAME_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

export const labRunInput = z.object({
  kind: z.enum(["agent", "human"]),
  agent: z.string().trim().max(60).optional(),
  agent_mode: z.string().trim().max(60).optional(),
  start_url: z.string().trim().max(400),
  scenario: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(500).optional(),
  ttl_days: z.number().int().min(1).max(LAB_LINK_MAX_TTL_S / 86400).default(2),
});
export type LabRunInput = z.infer<typeof labRunInput>;

export interface LabRunRow {
  label: string; merchant_id: string; kind: "agent" | "human"; agent: string | null; agent_mode: string | null;
  start_url: string; scenario: string | null; notes: string | null; created_by_kind: "merchant" | "uhoney"; created_by: string;
  created_at: Date; expires_at: Date; closed_at: Date | null;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "run";

/** The run's link: its start page with ?lab=<signed token>. */
export function labRunLink(run: Pick<LabRunRow, "label" | "start_url" | "expires_at">, secret: string): string {
  const token = signLabToken(run.label, Math.floor(new Date(run.expires_at).getTime() / 1000), secret);
  const url = new URL(run.start_url);
  url.searchParams.set("lab", token);
  return url.toString();
}

/** Start page must be http(s) on one of the merchant's domains (or localhost, for development). */
async function checkStartUrl(tx: MerchantTx, merchantId: string, raw: string): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  let u: URL;
  try { u = new URL(raw); } catch { return { ok: false, error: "Start page must be a full URL, such as https://shop.example.com/." }; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, error: "Start page must be http or https." };
  u.searchParams.delete("lab");
  u.hash = "";
  const host = u.hostname.toLowerCase();
  if (!LOCAL_HOSTS.has(host)) {
    if (u.protocol !== "https:") return { ok: false, error: "Start page must use https." };
    const [d] = await tx`SELECT 1 FROM merchant_domains WHERE merchant_id = ${merchantId} AND host = ${host}`;
    if (!d) return { ok: false, error: `${host} isn't one of your domains. Add it under Settings → Domains first.` };
  }
  return { ok: true, url: u.toString() };
}

export async function createLabRun(
  tx: MerchantTx, merchantId: string, input: LabRunInput, by: { kind: "merchant" | "uhoney"; name: string }, secret: string,
): Promise<{ ok: true; run: LabRunRow; link: string } | { ok: false; error: string }> {
  if (!secret) return { ok: false, error: "Test runs aren't enabled on this server (LAB_LINK_SECRET is not set)." };
  const start = await checkStartUrl(tx, merchantId, input.start_url);
  if (!start.ok) return start;
  const agent = input.kind === "agent" ? input.agent || "other" : null;
  const label = merchantLabLabel(merchantId, `${slug(agent ?? "manual")}-${randomString(6, NAME_ALPHABET)}`);
  const expiresAt = new Date(Date.now() + input.ttl_days * 86400_000);
  const [run] = await tx<LabRunRow[]>`
    INSERT INTO merchant_lab_runs (label, merchant_id, kind, agent, agent_mode, start_url, scenario, notes, created_by_kind, created_by, expires_at)
    VALUES (${label}, ${merchantId}, ${input.kind}, ${agent}, ${input.kind === "agent" ? input.agent_mode || null : null}, ${start.url},
            ${input.scenario || null}, ${input.notes || null}, ${by.kind}, ${by.name}, ${expiresAt})
    RETURNING *`;
  return { ok: true, run: run!, link: labRunLink(run!, secret) };
}

/** `merchantId` set: the merchant closing one of its own runs (never uHoney's). null: a uHoney admin, any run. */
export async function closeLabRun(tx: MerchantTx, merchantId: string | null, label: string): Promise<LabRunRow | null> {
  const [run] = await tx<LabRunRow[]>`
    UPDATE merchant_lab_runs SET closed_at = coalesce(closed_at, now())
    WHERE label = ${label} ${merchantId ? tx`AND merchant_id = ${merchantId} AND created_by_kind = 'merchant'` : tx``}
    RETURNING *`;
  return run ?? null;
}

/**
 * Runs with what was seen: visits, the detected agents and drivers, orders and their outcomes, and
 * label coverage (of every event in the run's sessions, how many carried the label — anything under
 * 100% means part of the run was not labelled, e.g. the agent lost the link).
 */
export async function listLabRuns(tx: MerchantTx, merchantId: string | null, secret: string, opts: { limit?: number; before?: string; withLinks?: boolean; label?: string; createdBy?: "merchant" | "uhoney" } = {}) {
  const limit = Math.min(Math.max(opts.limit ?? 25, 1), 200);
  const before = opts.before && !Number.isNaN(Date.parse(opts.before)) ? new Date(opts.before) : null;
  const rows = await tx`
    SELECT r.*, m.company,
           coalesce(vs.visits, 0) AS visits, vs.last_seen, coalesce(vs.detected_agents, '{}') AS detected_agents,
           coalesce(vs.drivers, '{}') AS drivers, coalesce(vs.buckets, '{}') AS buckets, coalesce(vs.proven, 0) AS proven,
           vs.max_probability, vs.visit_ids,
           coalesce(os.orders, 0) AS orders, coalesce(os.decisions, '{}') AS decisions, coalesce(os.outcomes, '{}') AS outcomes, os.amount,
           cv.events_total, cv.events_labeled,
           res.agent_location AS result_agent_location, res.outcome AS result_outcome, res.verdict AS result_verdict,
           res.interventions AS result_interventions, res.order_id AS result_order_id, res.reported_at AS result_reported_at
    FROM merchant_lab_runs r
    LEFT JOIN merchant_lab_run_results res ON res.label = r.label
    JOIN merchants m ON m.merchant_id = r.merchant_id
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS visits, max(v.last_at) AS last_seen,
             array_remove(array_agg(DISTINCT v.agent), NULL) AS detected_agents,
             array_agg(DISTINCT v.driver) AS drivers, array_agg(DISTINCT v.bucket) AS buckets,
             count(*) FILTER (WHERE v.proven)::int AS proven, max(v.probability) AS max_probability,
             (array_agg(v.visit_id ORDER BY v.last_at DESC))[1:20] AS visit_ids
      FROM merchant_visits v WHERE v.merchant_id = r.merchant_id AND v.lab_label = r.label AND v.lab_verified
    ) vs ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS orders, array_agg(DISTINCT a.decision) FILTER (WHERE a.decision IS NOT NULL) AS decisions, sum(a.amount)::bigint AS amount,
             (SELECT array_agg(DISTINCT f.outcome) FROM feedback f WHERE f.assessment_id = ANY(array_agg(a.assessment_id))) AS outcomes
      FROM assessments a JOIN merchant_visits v ON v.visit_id = a.visit_id
      WHERE a.merchant_id = r.merchant_id AND v.lab_label = r.label AND v.lab_verified
    ) os ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS events_total, count(*) FILTER (WHERE e.lab_label = r.label AND e.lab_verified)::int AS events_labeled
      FROM merchant_events e
      WHERE e.merchant_id = r.merchant_id AND e.created_at >= r.created_at
        AND e.session_id IN (SELECT v.session_id FROM merchant_visits v WHERE v.merchant_id = r.merchant_id AND v.lab_label = r.label AND v.lab_verified)
    ) cv ON true
    WHERE true ${merchantId ? tx`AND r.merchant_id = ${merchantId}` : tx``} ${opts.label ? tx`AND r.label = ${opts.label}` : tx``} ${opts.createdBy ? tx`AND r.created_by_kind = ${opts.createdBy}` : tx``} ${before ? tx`AND r.created_at < ${before}` : tx``}
    ORDER BY r.created_at DESC
    LIMIT ${limit}`;
  const now = Date.now();
  return (rows as any[]).map((r: any) => ({
    ...r,
    status: r.closed_at ? "closed" : new Date(r.expires_at).getTime() <= now ? "expired" : "open",
    coverage: r.events_total ? r.events_labeled / r.events_total : null,
    link: opts.withLinks !== false && secret && !r.closed_at && new Date(r.expires_at).getTime() > now ? labRunLink(r, secret) : null,
  }));
}

/** Next-page cursor: the oldest run's created_at, when the page was full. */
export const nextBefore = (runs: Array<{ created_at: Date | string }>, limit: number) =>
  runs.length >= limit && runs.length ? new Date(runs[runs.length - 1]!.created_at).toISOString() : null;

/** What actually happened in a run, reported by whoever ran it (the Manager's purchase matrix). */
export const labRunResultInput = z.object({
  agent_location: z.enum(["cloud", "local", "unknown"]).optional(),
  browser: z.string().max(200).optional(),
  flow: z.string().max(100).optional(),
  outcome: z.enum(["completed", "needs_takeover", "timeout", "agent_gave_up", "driver_error"]).optional(),
  interventions: z.number().int().min(0).max(1000).optional(),
  verdict: z.enum(["pass", "fail", "ambiguous", "not_checked"]).optional(),
  order_id: z.string().max(128).optional(),
  payment_ref: z.string().max(128).optional(),
  amount_cents: z.number().int().min(0).max(100_000_000).optional(),
  prompt: z.string().max(10_000).optional(),
  transcript: z.string().max(300_000).optional(),
  run_log: z.string().max(300_000).optional(),
  details: z.record(z.unknown()).optional(),
});

export async function saveLabRunResult(tx: MerchantTx, label: string, input: z.infer<typeof labRunResultInput>, reportedBy: string) {
  const [run] = await tx<{ merchant_id: string }[]>`SELECT merchant_id FROM merchant_lab_runs WHERE label = ${label}`;
  if (!run) return null;
  const row = {
    label, merchant_id: run.merchant_id, reported_by: reportedBy, reported_at: new Date(),
    agent_location: input.agent_location ?? null, browser: input.browser ?? null, flow: input.flow ?? null, outcome: input.outcome ?? null,
    interventions: input.interventions ?? null, verdict: input.verdict ?? null, order_id: input.order_id ?? null, payment_ref: input.payment_ref ?? null,
    amount_cents: input.amount_cents ?? null, prompt: input.prompt ?? null, transcript: input.transcript ?? null, run_log: input.run_log ?? null,
    details: tx.json((input.details ?? {}) as any),
  };
  const [saved] = await tx`
    INSERT INTO merchant_lab_run_results ${tx(row as any)}
    ON CONFLICT (label) DO UPDATE SET
      reported_at = EXCLUDED.reported_at, reported_by = EXCLUDED.reported_by, agent_location = EXCLUDED.agent_location, browser = EXCLUDED.browser,
      flow = EXCLUDED.flow, outcome = EXCLUDED.outcome, interventions = EXCLUDED.interventions, verdict = EXCLUDED.verdict,
      order_id = EXCLUDED.order_id, payment_ref = EXCLUDED.payment_ref, amount_cents = EXCLUDED.amount_cents, prompt = EXCLUDED.prompt,
      transcript = EXCLUDED.transcript, run_log = EXCLUDED.run_log, details = EXCLUDED.details
    RETURNING label, merchant_id, reported_at, agent_location, outcome, verdict, interventions`;
  return saved;
}

/** Result fields a merchant sees: what happened, never the prompt, transcript or run log (uHoney's test tooling). */
const MERCHANT_RESULT_COLS = ["reported_at", "agent_location", "browser", "flow", "outcome", "interventions", "verdict", "order_id", "amount_cents"] as const;
const ADMIN_RESULT_COLS = [...MERCHANT_RESULT_COLS, "reported_by", "payment_ref", "prompt", "transcript", "run_log", "details"] as const;

/**
 * One run with its result and visits (test and live keys both: a run belongs to a site, not a key mode).
 * `merchantId` null: any merchant (uHoney admin). `audience` decides which result fields are returned.
 */
export async function getLabRun(tx: MerchantTx, merchantId: string | null, label: string, secret: string, audience: "admin" | "merchant", withLink: boolean) {
  // A merchant sees only the runs it created; uHoney's own runs on its site stay internal.
  const [run] = await listLabRuns(tx, merchantId, secret, { label, limit: 1, withLinks: withLink, createdBy: audience === "merchant" ? "merchant" : undefined });
  if (!run) return null;
  const cols = audience === "admin" ? ADMIN_RESULT_COLS : MERCHANT_RESULT_COLS;
  const [result] = await tx`SELECT ${tx(cols as unknown as string[])} FROM merchant_lab_run_results WHERE label = ${label}`;
  const visits = (await Promise.all([false, true].map((livemode) =>
    listVisits(tx, { merchantId: run.merchant_id, livemode }, { labLabel: label, limit: 200, includeModel: audience === "admin" && ml().enabled }))))
    .flat().sort((a: any, b: any) => new Date(b.last_at).getTime() - new Date(a.last_at).getTime());
  return { run, result: result ?? null, visits };
}
