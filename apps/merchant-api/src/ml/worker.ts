import type { MerchantSql } from "@honeypot/merchant-db";
import { ml } from "./runtime.js";

/**
 * Shadow scoring (docs/ML.md), separate from the rules' scoring tick so it can never slow or break it:
 * visits are scored from their stored whole-visit features, Pay assessments from features_at_pay.
 * A visit is (re)scored when its features changed since the last model score or the model version changed,
 * so turning ML on, or switching versions, backfills everything in batches.
 */
const BATCH = 300;

export async function runMlTick(sql: MerchantSql): Promise<{ visits: number; assessments: number }> {
  const rt = ml();
  const b = rt.active;
  if (!b) return { visits: 0, assessments: 0 };
  const version = b.meta.version;
  const fv = b.meta.feature_version;

  const visits = await sql<{ visit_id: string; features: Record<string, unknown> | null }[]>`
    SELECT visit_id, features FROM merchant_visits
    WHERE features IS NOT NULL AND feature_version = ${fv}
      AND (model_version IS DISTINCT FROM ${version} OR model_scored_at < computed_at)
    ORDER BY last_at DESC LIMIT ${BATCH}`;
  for (const v of visits) {
    const s = rt.score(v.features);
    if (!s) continue;
    await sql`UPDATE merchant_visits SET model_version = ${version}, model_score = ${s.p_automated ?? null}, model_p_non_browser = ${s.p_non_browser ?? null},
              model_agent = ${s.agent ?? null}, model_location = ${s.location ?? null}, model_reasons = ${sql.json((s.reasons ?? []) as any)},
              model_scored_at = now() WHERE visit_id = ${v.visit_id}`;
  }

  const pays = await sql<{ assessment_id: string; features_at_pay: Record<string, unknown> }[]>`
    SELECT assessment_id, features_at_pay FROM assessments
    WHERE features_at_pay IS NOT NULL AND feature_version = ${fv} AND (model_at_pay->>'version') IS DISTINCT FROM ${version}
    ORDER BY created_at DESC LIMIT ${BATCH}`;
  for (const a of pays) {
    const s = rt.score(a.features_at_pay);
    if (s) await sql`UPDATE assessments SET model_at_pay = ${sql.json(s as any)} WHERE assessment_id = ${a.assessment_id}`;
  }
  return { visits: visits.length, assessments: pays.length };
}

/** Refresh the admin switches every 30 s and score every 10 s. Returns a stop function. */
export function startMl(sql: MerchantSql, log: (o: object) => void) {
  const rt = ml();
  if (!rt.enabled) return () => {};
  let busy = false;
  void rt.refresh(sql);
  const timers = [
    setInterval(() => { void rt.refresh(sql); }, 30_000),
    setInterval(() => {
      if (busy || !rt.active) return;
      busy = true;
      runMlTick(sql).catch((err) => log({ msg: "ml scoring tick failed", err: String(err?.message ?? err) })).finally(() => { busy = false; });
    }, 10_000),
  ];
  for (const t of timers) t.unref();
  return () => timers.forEach(clearInterval);
}
