/**
 * Backtest the ML model on past payments (docs/ML.md): rebuild each earlier order's features **as of its Pay
 * request** — the session's events cut at the moment of /v1/assess, exactly what the live route saw — and store
 * them as features_at_pay. The shadow ML tick then scores them (model_at_pay) like any new Pay. Idempotent: only
 * assessments without features_at_pay. Never changes the assessment's response or decision.
 *
 *   tsx src/ml/backfillPay.ts        (MERCHANT_ADMIN_DATABASE_URL from the environment)
 */
import { FEATURE_VERSION, visitEvidence, visitFeatures } from "@honeypot/detection";
import { createMerchantSql, type MerchantSql } from "@honeypot/merchant-db";
import { merchantVisits, type MerchantEventRow } from "../scoring/visits.js";
import { verdictFor } from "../scoring/verdict.js";
import { LOOKBACK_MS } from "../scoring/load.js";

export async function backfillPayFeatures(sql: MerchantSql): Promise<{ assessments: number; updated: number; unmatched: number }> {
  const rows = await sql<{ assessment_id: string; merchant_id: string; livemode: boolean; session_id: string; order_id: string; created_at: Date }[]>`
    SELECT assessment_id, merchant_id, livemode, session_id, order_id, created_at FROM assessments
    WHERE features_at_pay IS NULL AND session_id IS NOT NULL ORDER BY created_at`;
  let updated = 0, unmatched = 0;
  for (const a of rows) {
    const at = new Date(a.created_at);
    // The assess event the route inserted for this order (same session, same order id, within a few seconds).
    const [ev] = await sql<{ event_id: string; created_at: Date }[]>`
      SELECT event_id, created_at FROM merchant_events
      WHERE merchant_id = ${a.merchant_id} AND livemode = ${a.livemode} AND session_id = ${a.session_id} AND kind = 'assess'
        AND data->'order'->>'id' = ${a.order_id} AND created_at BETWEEN ${new Date(at.getTime() - 10_000)} AND ${new Date(at.getTime() + 10_000)}
      ORDER BY abs(extract(epoch FROM created_at - ${at})) LIMIT 1`;
    if (!ev) { unmatched++; continue; }
    const cut = new Date(ev.created_at);
    const events = await sql<MerchantEventRow[]>`
      SELECT event_id, session_id, kind, name, created_at, page_view_id, path, host(ip) AS ip, user_agent, accept_language, identity, data, lab_label, lab_verified
      FROM merchant_events WHERE merchant_id = ${a.merchant_id} AND livemode = ${a.livemode} AND session_id = ${a.session_id}
        AND created_at >= ${new Date(cut.getTime() - LOOKBACK_MS)}
        -- up to and including the assess event (timestamps carry microseconds; JS Dates only milliseconds)
        AND created_at <= (SELECT created_at FROM merchant_events WHERE event_id = ${ev.event_id})
      ORDER BY created_at, event_id LIMIT 20000`;
    const visit = merchantVisits(events).find((v) => v.requests.some((r) => r.request_id === ev.event_id));
    if (!visit) { unmatched++; continue; }
    const verdict = verdictFor(visit, cut);
    const features = visitFeatures(visitEvidence(visit, cut), verdict.score);
    const r = await sql`UPDATE assessments SET features_at_pay = ${sql.json(features as any)}, feature_version = ${FEATURE_VERSION}
                        WHERE assessment_id = ${a.assessment_id} AND features_at_pay IS NULL RETURNING 1`;
    updated += r.length;
  }
  return { assessments: rows.length, updated, unmatched };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.MERCHANT_ADMIN_DATABASE_URL;
  if (!url) { console.error("MERCHANT_ADMIN_DATABASE_URL is not set"); process.exit(1); }
  const sql = createMerchantSql(url, 2);
  backfillPayFeatures(sql).then((r) => { console.log(JSON.stringify(r)); return sql.end(); }).catch(async (e) => { console.error(e); await sql.end(); process.exit(1); });
}
