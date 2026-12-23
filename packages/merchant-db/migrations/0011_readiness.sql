-- Agent Readiness (docs/agent-readiness/product-discovery.md §0). Everything lives in its own schema so the
-- module can move to its own database later: no foreign keys into public, only an FK-less merchant_id.
-- Access goes through the group role readiness_rw (granted to merchant_admin) and, for a merchant's own
-- runs, row-level security for merchant_app, keyed on the same app.merchant_id setting as public tables.

CREATE SCHEMA readiness;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'readiness_rw') THEN
    CREATE ROLE readiness_rw NOLOGIN;
  END IF;
END $$;
GRANT readiness_rw TO merchant_admin;

-- Admin switches, one row (Admin → Readiness → Settings).
CREATE TABLE readiness.settings (
  id                      boolean PRIMARY KEY DEFAULT true CHECK (id),
  evidence_enabled        boolean NOT NULL DEFAULT true,
  evidence_resolution     text NOT NULL DEFAULT 'standard' CHECK (evidence_resolution IN ('low', 'standard', 'high')),
  evidence_failures_only  boolean NOT NULL DEFAULT false,
  updated_at              timestamptz NOT NULL DEFAULT now(),
  updated_by              text CHECK (char_length(updated_by) <= 100)
);
INSERT INTO readiness.settings (id) VALUES (true);

-- Plans and their limits. Everything is free for now (free_beta); checks read limits from here.
CREATE TABLE readiness.plans (
  plan_id     text PRIMARY KEY CHECK (plan_id ~ '^[a-z0-9_]{1,40}$'),
  name        text NOT NULL,
  limits      jsonb NOT NULL,
  is_default  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_readiness_plans_default ON readiness.plans (is_default) WHERE is_default;
INSERT INTO readiness.plans (plan_id, name, limits, is_default) VALUES
  ('free_beta', 'Free (beta)', '{"scan_requests_per_month": 20, "max_depth": "deep", "agents": ["claude-in-chrome"], "history_days": 365, "evidence_days": 90}', true);

-- Per-merchant plan (absent: the default plan).
CREATE TABLE readiness.entitlements (
  merchant_id  text PRIMARY KEY CHECK (merchant_id ~ '^mer_[0-9A-HJKMNP-TV-Z]{8}$'),
  plan_id      text NOT NULL REFERENCES readiness.plans,
  overrides    jsonb NOT NULL DEFAULT '{}',
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   text
);

-- Agents a run can use. Every run is executed by uHoney (our runners, our accounts), never the merchant.
CREATE TABLE readiness.agents (
  agent_id    text PRIMARY KEY CHECK (agent_id ~ '^[a-z0-9-]{1,40}$'),
  name        text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('reference', 'browser-extension', 'consumer-agent', 'framework')),
  mode        text NOT NULL CHECK (mode IN ('synthetic', 'real')),
  execution   text NOT NULL CHECK (execution IN ('uhoney-local', 'uhoney-cloud')),
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'planned', 'disabled')),
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO readiness.agents (agent_id, name, kind, mode, execution, status, note) VALUES
  ('claude-in-chrome', 'Claude in Chrome', 'browser-extension', 'real', 'uhoney-local', 'active', 'Run from a Claude Code session on request; results pushed over the SSH tunnel.'),
  ('uhoney-reference', 'uHoney reference agent', 'reference', 'synthetic', 'uhoney-cloud', 'planned', 'Phase 3: Claude browser tooling on a managed cloud browser.');

-- Runner tokens (rk_…): only the hash is stored; the value is shown once when an admin creates it.
CREATE TABLE readiness.runner_tokens (
  token_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  token_hash    text NOT NULL UNIQUE,
  display       text NOT NULL,
  created_by    text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);

-- One scan of one site. result holds the validated ScanResult; score is recomputed by the server.
CREATE TABLE readiness.runs (
  run_id           text PRIMARY KEY CHECK (run_id ~ '^rr_[A-Za-z0-9]{20}$'),
  host             text NOT NULL CHECK (host ~ '^[a-z0-9.-]{1,253}$'),
  merchant_id      text CHECK (merchant_id ~ '^mer_[0-9A-HJKMNP-TV-Z]{8}$'),
  status           text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed', 'failed')),
  agent_id         text NOT NULL REFERENCES readiness.agents,
  runner_kind      text NOT NULL CHECK (runner_kind IN ('local', 'cloud')),
  operator         text NOT NULL,
  runner_token_id  uuid REFERENCES readiness.runner_tokens,
  depth            text NOT NULL DEFAULT 'standard',
  request_id       uuid,
  evidence_policy  jsonb NOT NULL,
  archetype        text,
  beta             boolean NOT NULL DEFAULT false,
  rubric_version   text,
  overall          smallint,
  web_level        smallint,
  protocol_level   text,
  confidence       text,
  coverage         real,
  score            jsonb,
  result           jsonb,
  error            text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  completed_at     timestamptz
);
CREATE INDEX readiness_runs_host ON readiness.runs (host, created_at DESC);
CREATE INDEX readiness_runs_merchant ON readiness.runs (merchant_id, created_at DESC) WHERE merchant_id IS NOT NULL;

-- Findings, one row each, for lists across runs ("top issues"). Copied from result on completion.
CREATE TABLE readiness.findings (
  finding_id        bigserial PRIMARY KEY,
  run_id            text NOT NULL REFERENCES readiness.runs ON DELETE CASCADE,
  merchant_id       text,
  check_id          text NOT NULL,
  category          text NOT NULL,
  severity          text NOT NULL,
  result            text NOT NULL,
  door              text,
  url               text,
  test_performed    text,
  expected          text,
  actual            text,
  impact            text,
  recommendation    text,
  confidence        real,
  conversion_lever  text,
  evidence          text[] NOT NULL DEFAULT '{}'
);
CREATE INDEX readiness_findings_run ON readiness.findings (run_id);

-- Evidence metadata; images live in S3 (storage = 's3') or, without a bucket configured, in evidence_blobs.
CREATE TABLE readiness.evidence (
  evidence_id   text PRIMARY KEY CHECK (evidence_id ~ '^ev_[A-Za-z0-9]{20}$'),
  run_id        text NOT NULL REFERENCES readiness.runs ON DELETE CASCADE,
  merchant_id   text,
  key           text NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('image', 'text')),
  content_type  text NOT NULL,
  bytes         integer NOT NULL,
  width         integer,
  height        integer,
  storage       text NOT NULL CHECK (storage IN ('pg', 's3')),
  storage_key   text,
  storage_version text,  -- S3 VersionId: deleting that version removes the bytes (the bucket is versioned)
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, key)
);
CREATE TABLE readiness.evidence_blobs (
  evidence_id  text PRIMARY KEY REFERENCES readiness.evidence ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  merchant_id  text,
  data         bytea NOT NULL
);

-- Scan requests from the dashboards. Until cloud runners exist they are picked up from Claude Code.
CREATE TABLE readiness.requests (
  request_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host          text NOT NULL CHECK (host ~ '^[a-z0-9.-]{1,253}$'),
  merchant_id   text,
  agent_id      text NOT NULL REFERENCES readiness.agents,
  depth         text NOT NULL DEFAULT 'standard',
  note          text CHECK (char_length(note) <= 500),
  requested_by  text NOT NULL,
  status        text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'cancelled')),
  run_id        text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX readiness_requests_status ON readiness.requests (status, created_at);

CREATE TABLE readiness.audit (
  audit_id    bigserial PRIMARY KEY,
  actor       text NOT NULL,
  action      text NOT NULL,
  merchant_id text,
  detail      jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- access

GRANT USAGE ON SCHEMA readiness TO readiness_rw, merchant_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA readiness TO readiness_rw;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA readiness TO readiness_rw, merchant_app;

-- Merchants read their own runs and request scans; nothing else.
GRANT SELECT ON readiness.runs, readiness.findings, readiness.evidence, readiness.evidence_blobs, readiness.requests,
  readiness.agents, readiness.plans, readiness.entitlements, readiness.settings TO merchant_app;
GRANT INSERT ON readiness.requests, readiness.audit TO merchant_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['runs', 'findings', 'evidence', 'evidence_blobs', 'requests', 'entitlements', 'audit']
  LOOP
    EXECUTE format('ALTER TABLE readiness.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE readiness.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON readiness.%I TO merchant_app USING (merchant_id = public.current_merchant()) WITH CHECK (merchant_id = public.current_merchant())', t);
    EXECUTE format('CREATE POLICY admin_all ON readiness.%I TO readiness_rw USING (true) WITH CHECK (true)', t);
  END LOOP;
END $$;
