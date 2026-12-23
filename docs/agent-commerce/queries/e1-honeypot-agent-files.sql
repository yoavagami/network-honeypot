-- E1 baseline: which clients request agent-oriented files on the honeypot (docs/agent-commerce/experiments-e1-e2.md).
-- Read-only aggregates; selects no IPs. Run on the server:
--   docker compose exec -T postgres psql -U honeypot_owner -d honeypot \
--     -c "SET default_transaction_read_only = on;" -f - < docs/agent-commerce/queries/e1-honeypot-agent-files.sql
\pset footer off
\echo '== window'
SELECT min(created_at)::date AS first_day, max(created_at)::date AS last_day, count(*) AS requests FROM requests;
\echo '== agent-file paths (all traffic)'
WITH r AS (
  SELECT path, user_agent_raw AS ua, status_code FROM requests
  WHERE path ~* '^/(robots\.txt|sitemap[^/]*\.xml|llms(-full)?\.txt|ai\.txt|agent-commerce\.json|\.well-known/.*)$'
)
SELECT CASE
    WHEN path ~* '^/robots\.txt$' THEN 'robots.txt'
    WHEN path ~* '^/sitemap' THEN 'sitemap*.xml'
    WHEN path ~* '^/llms' THEN path
    WHEN path ~* '^/\.well-known/(security\.txt|acme-challenge)' THEN '/.well-known/(security|acme)'
    WHEN path ~* '^/\.well-known/' THEN regexp_replace(path, '^(/\.well-known/[^/]+).*$', '\1')
    ELSE path END AS path_group,
  count(*) AS hits, count(DISTINCT ua) AS distinct_uas
FROM r GROUP BY 1 ORDER BY 2 DESC LIMIT 40;
\echo '== who asks for agent files (by agent family)'
WITH r AS (
  SELECT path, coalesce(user_agent_raw,'') AS ua FROM requests
  WHERE path ~* '^/(robots\.txt|llms(-full)?\.txt|ai\.txt|agent-commerce\.json|\.well-known/(ucp|acp|mcp|agent|ai-plugin|openid|oauth|llms)[^ ]*)$'
), f AS (
  SELECT path, CASE
    WHEN ua ~* 'ChatGPT-User' THEN 'ChatGPT-User (user-triggered)'
    WHEN ua ~* 'OAI-SearchBot' THEN 'OAI-SearchBot'
    WHEN ua ~* 'GPTBot' THEN 'GPTBot (training)'
    WHEN ua ~* 'Claude-User' THEN 'Claude-User (user-triggered)'
    WHEN ua ~* 'Claude-SearchBot' THEN 'Claude-SearchBot'
    WHEN ua ~* 'ClaudeBot' THEN 'ClaudeBot (training)'
    WHEN ua ~* 'Perplexity-User' THEN 'Perplexity-User'
    WHEN ua ~* 'PerplexityBot' THEN 'PerplexityBot'
    WHEN ua ~* 'Google-Extended|GoogleOther|Google-CloudVertexBot' THEN 'Google AI crawlers'
    WHEN ua ~* 'Googlebot' THEN 'Googlebot'
    WHEN ua ~* 'bingbot' THEN 'Bingbot'
    WHEN ua ~* 'Applebot' THEN 'Applebot'
    WHEN ua ~* 'Amazonbot' THEN 'Amazonbot'
    WHEN ua ~* 'meta-external' THEN 'Meta AI'
    WHEN ua ~* 'Bytespider' THEN 'Bytespider'
    WHEN ua ~* 'CCBot' THEN 'CCBot'
    WHEN ua ~* 'curl|python|go-http|wget|httpx|node-fetch|axios|okhttp|java/' THEN 'scripts/libraries'
    WHEN ua ~* 'Mozilla' THEN 'browser-like UA'
    WHEN ua = '' THEN '(no UA)'
    ELSE 'other' END AS family,
    CASE WHEN path ~* 'robots' THEN 'robots' WHEN path ~* 'llms|ai\.txt' THEN 'llms/ai.txt' ELSE 'well-known agent/protocol' END AS kind
  FROM r)
SELECT family, kind, count(*) AS hits FROM f GROUP BY 1,2 ORDER BY 3 DESC LIMIT 40;
\echo '== any request mentioning ucp/acp/mcp/agent-commerce'
SELECT path, count(*) FROM requests WHERE path ~* '(ucp|/acp|mcp|agent-commerce|agents\.json|ai-plugin)' GROUP BY 1 ORDER BY 2 DESC LIMIT 15;
\echo '== verified/claimed agent identities and what they fetched (request_signals)'
SELECT s.identity_verdict, coalesce(s.identity_agent,'-') AS agent,
  count(*) AS requests,
  count(*) FILTER (WHERE r.path ~* '^/robots\.txt$') AS robots,
  count(*) FILTER (WHERE r.path ~* '^/(llms(-full)?|ai)\.txt$') AS llms,
  count(*) FILTER (WHERE r.path ~* '^/\.well-known/') AS well_known,
  count(*) FILTER (WHERE r.path ~* '^/sitemap') AS sitemap
FROM request_signals s JOIN requests r ON r.request_id = s.request_id AND r.created_at = s.created_at
GROUP BY 1,2 ORDER BY 3 DESC LIMIT 25;
\echo '== test runs (lab runs) by agent: did they fetch agent files?'
SELECT l.kind, coalesce(l.agent,'-') AS agent, count(DISTINCT l.label) AS runs, count(r.*) AS requests,
  count(*) FILTER (WHERE r.path ~* '^/robots\.txt$') AS robots,
  count(*) FILTER (WHERE r.path ~* '^/(llms(-full)?|ai)\.txt$') AS llms,
  count(*) FILTER (WHERE r.path ~* '^/\.well-known/') AS well_known,
  count(*) FILTER (WHERE r.path ~* '^/sitemap') AS sitemap
FROM lab_runs l
LEFT JOIN request_signals s ON s.lab_label = l.label
LEFT JOIN requests r ON r.request_id = s.request_id AND r.created_at = s.created_at
GROUP BY 1,2 ORDER BY 3 DESC;
