-- E2 baseline: how agents do in merchant test runs today (docs/agent-commerce/experiments-e1-e2.md).
-- Read-only aggregates; transcripts are only keyword-counted, never selected. Run on the server:
--   docker compose exec -T postgres psql -U honeypot_owner -d merchant \
--     -c "SET default_transaction_read_only = on;" -f - < docs/agent-commerce/queries/e2-merchant-test-runs.sql
\pset footer off
\echo '== merchant test runs: outcome by agent'
SELECT m.company, l.kind, coalesce(l.agent,'-') AS agent, coalesce(l.agent_mode,'-') AS mode, count(*) AS runs,
  count(r.*) AS with_result,
  count(*) FILTER (WHERE r.outcome='completed') AS completed,
  count(*) FILTER (WHERE r.outcome='needs_takeover') AS takeover,
  count(*) FILTER (WHERE r.outcome IN ('timeout','agent_gave_up','driver_error')) AS failed,
  round(avg(r.interventions),2) AS avg_interventions,
  min(l.created_at)::date AS first, max(l.created_at)::date AS last
FROM merchant_lab_runs l JOIN merchants m USING (merchant_id) LEFT JOIN merchant_lab_run_results r USING (label)
GROUP BY 1,2,3,4 ORDER BY 1,5 DESC;
\echo '== per agent run: pages, time, reached checkout/pay (visits tagged with the run)'
SELECT coalesce(l.agent,'-') AS agent, l.kind, count(DISTINCT l.label) AS runs,
  round(avg(v.pages),1) AS avg_pages, round(avg(v.minutes)::numeric,1) AS avg_minutes,
  count(*) FILTER (WHERE v.checkout) AS runs_reached_checkout, count(*) FILTER (WHERE v.pay) AS runs_reached_pay
FROM merchant_lab_runs l
JOIN LATERAL (SELECT sum(page_count) AS pages, extract(epoch FROM max(last_at)-min(first_at))/60 AS minutes,
                     bool_or(reached_checkout) AS checkout, bool_or(reached_pay) AS pay
              FROM merchant_visits WHERE lab_label = l.label) v ON true
GROUP BY 1,2 ORDER BY 3 DESC;
\echo '== result flows and verdicts'
SELECT coalesce(flow,'-') AS flow, coalesce(outcome,'-') AS outcome, coalesce(verdict,'-') AS verdict, count(*) FROM merchant_lab_run_results GROUP BY 1,2,3 ORDER BY 4 DESC LIMIT 20;
\echo '== where agents struggled: keyword counts across transcripts and run logs (runs mentioning each)'
SELECT k AS topic, count(*) FILTER (WHERE (coalesce(transcript,'')||' '||coalesce(run_log,'')) ~* pat) AS runs_mentioning, count(*) AS runs_with_text
FROM merchant_lab_run_results, (VALUES
  ('shipping / delivery cost','shipping|delivery cost|verzend'),
  ('country / address form','country|postcode|postal|address'),
  ('size / variant','size|variant|colou?r'),
  ('cookie banner','cookie'),
  ('login / account','log ?in|sign ?in|account'),
  ('payment method','card|apple pay|google pay|paypal|ideal|klarna|stripe'),
  ('3DS / verification','3ds|3-d secure|verif|authenticat|one-time|otp'),
  ('price / total confusion','total|price|subtotal'),
  ('out of stock','out of stock|sold out|unavailable'),
  ('search','search')) t(k, pat)
WHERE transcript IS NOT NULL OR run_log IS NOT NULL
GROUP BY 1 ORDER BY 2 DESC;
\echo '== real-traffic agent visits on merchant sites (not test runs): funnel by agent'
SELECT m.company, coalesce(v.agent,'(unnamed)') AS agent, v.type, count(*) AS visits,
  count(*) FILTER (WHERE v.reached_checkout) AS reached_checkout, count(*) FILTER (WHERE v.reached_pay) AS reached_pay,
  round(avg(v.page_count),1) AS avg_pages
FROM merchant_visits v JOIN merchants m USING (merchant_id)
WHERE v.lab_label IS NULL AND v.livemode AND v.bucket IN ('ai_agent','probably_ai_agent')
GROUP BY 1,2,3 ORDER BY 4 DESC LIMIT 15;

\echo '== honeypot side (run against -d honeypot): who fetched agent-protocol files, by user agent'
-- SELECT regexp_replace(path, '^(/\.well-known/[^/]+).*$', '\1') AS path, left(coalesce(user_agent_raw,'(none)'),90) AS ua, count(*)
-- FROM requests WHERE path ~* '^/(llms(-full)?\.txt|\.well-known/(ucp|mcp|agents?|agent-card|ai-plugin|agent-skills|api-catalog|ai-catalog|ard))'
-- GROUP BY 1,2 ORDER BY 3 DESC LIMIT 25;
