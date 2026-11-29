-- Training dataset, Phase 1.
-- C. The flat feature vector of each scored visit (packages/detection/src/features.ts) and its version.
ALTER TABLE merchant_visits ADD COLUMN features jsonb, ADD COLUMN feature_version text;

-- B. What actually happened in a test run, reported by whoever ran it (the Manager's purchase
-- matrix): where the agent ran, the task, interventions, the independently verified order, and
-- the full transcript and log. One row per run; a later report replaces it.
CREATE TABLE merchant_lab_run_results (
  label           text PRIMARY KEY REFERENCES merchant_lab_runs (label) ON DELETE CASCADE,
  merchant_id     text NOT NULL REFERENCES merchants (merchant_id) ON DELETE CASCADE,
  reported_at     timestamptz NOT NULL DEFAULT now(),
  reported_by     text NOT NULL CHECK (char_length(reported_by) <= 200),
  agent_location  text CHECK (agent_location IN ('cloud', 'local', 'unknown')),
  browser         text CHECK (char_length(browser) <= 200),
  flow            text CHECK (char_length(flow) <= 100),
  outcome         text CHECK (outcome IN ('completed', 'needs_takeover', 'timeout', 'agent_gave_up', 'driver_error')),
  interventions   integer CHECK (interventions >= 0),
  verdict         text CHECK (verdict IN ('pass', 'fail', 'ambiguous', 'not_checked')),
  order_id        text CHECK (char_length(order_id) <= 128),
  payment_ref     text CHECK (char_length(payment_ref) <= 128),
  amount_cents    integer,
  prompt          text CHECK (char_length(prompt) <= 10000),
  transcript      text CHECK (char_length(transcript) <= 300000),
  run_log         text CHECK (char_length(run_log) <= 300000),
  details         jsonb NOT NULL DEFAULT '{}'::jsonb,
  CHECK (label LIKE 'm.' || merchant_id || '.%')
);
ALTER TABLE merchant_lab_run_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_lab_run_results FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON merchant_lab_run_results TO merchant_app USING (merchant_id = current_merchant()) WITH CHECK (merchant_id = current_merchant());
CREATE POLICY admin_all ON merchant_lab_run_results TO merchant_admin USING (true) WITH CHECK (true);
GRANT SELECT ON merchant_lab_run_results TO merchant_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON merchant_lab_run_results TO merchant_admin;

-- A. Visits from verified test runs are training ground truth: kept past the merchant's retention
-- (as the honeypot keeps lab_verified rows). Index for the retention job's exemption and the export.
CREATE INDEX idx_merchant_events_lab ON merchant_events (lab_label) WHERE lab_verified;
