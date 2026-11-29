/**
 * One-off / on-deploy: fill merchant_visits.features for visits scored before features existed
 * (or under an older FEATURE_VERSION). Loads each session's full event history, rebuilds its
 * visits exactly as the scoring worker does, and updates only `features` and `feature_version`
 * of visits that still exist — it never inserts, deletes or re-scores visits.
 *
 *   tsx src/scoring/backfillFeatures.ts        (MERCHANT_ADMIN_DATABASE_URL from the environment)
 */
import { FEATURE_VERSION, visitEvidence, visitFeatures } from "@honeypot/detection";
import { createMerchantSql } from "@honeypot/merchant-db";
import { merchantVisits } from "./visits.js";
import { verdictFor } from "./verdict.js";
import { visitIdFor } from "../ids.js";
import type { MerchantEventRow } from "./visits.js";

export async function backfillFeatures(sql: ReturnType<typeof createMerchantSql>): Promise<{ sessions: number; updated: number }> {
  const sessions = await sql<{ merchant_id: string; livemode: boolean; session_id: string }[]>`
    SELECT DISTINCT merchant_id, livemode, session_id FROM merchant_visits
    WHERE features IS NULL OR feature_version IS DISTINCT FROM ${FEATURE_VERSION}`;
  let updated = 0;
  for (const s of sessions) {
    const events = await sql<MerchantEventRow[]>`
      SELECT event_id, session_id, kind, name, created_at, page_view_id, path, host(ip) AS ip, user_agent, accept_language, identity, data, lab_label, lab_verified
      FROM merchant_events WHERE merchant_id = ${s.merchant_id} AND livemode = ${s.livemode} AND session_id = ${s.session_id}
      ORDER BY created_at, event_id LIMIT 20000`;
    if (!events.length) continue;
    const now = new Date(Math.max(...events.map((e) => new Date(e.created_at).getTime())) + 60_000);
    for (const v of merchantVisits(events)) {
      const verdict = verdictFor(v, now);
      const visitId = visitIdFor(s.merchant_id, v.id);
      const features = visitFeatures(visitEvidence(v, now), verdict.score);
      const r = await sql`UPDATE merchant_visits SET features = ${sql.json(features as any)}, feature_version = ${FEATURE_VERSION} WHERE visit_id = ${visitId} RETURNING 1`;
      updated += r.length;
    }
  }
  return { sessions: sessions.length, updated };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.MERCHANT_ADMIN_DATABASE_URL;
  if (!url) { console.error("MERCHANT_ADMIN_DATABASE_URL is not set"); process.exit(1); }
  const sql = createMerchantSql(url, 2);
  backfillFeatures(sql).then((r) => { console.log(JSON.stringify(r)); return sql.end(); }).catch(async (e) => { console.error(e); await sql.end(); process.exit(1); });
}
