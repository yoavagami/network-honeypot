-- Merchant test runs: a merchant (or a uHoney admin, for that merchant) creates a signed link from
-- the dashboard; opening it on the merchant's own site labels that browser's visits and orders as
-- ground truth. Labels are `m.<merchant_id>.<name>` (packages/detection/src/labToken.ts), signed so
-- they only verify on that merchant's site key. Every run is tagged with who created it, so it can
-- later be decided which runs go into training.
CREATE TABLE merchant_lab_runs (
  label            text PRIMARY KEY CHECK (label ~ '^m\.mer_[0-9A-HJKMNP-TV-Z]{8}\.[a-z0-9][a-z0-9-]{0,39}$'),
  merchant_id      text NOT NULL REFERENCES merchants (merchant_id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('agent', 'human')),
  agent            text CHECK (char_length(agent) <= 60),
  agent_mode       text CHECK (char_length(agent_mode) <= 60),
  start_url        text NOT NULL CHECK (char_length(start_url) <= 500),
  scenario         text CHECK (char_length(scenario) <= 200),
  notes            text CHECK (char_length(notes) <= 500),
  -- 'merchant' = a merchant user; 'uhoney' = a uHoney admin on the merchant's behalf
  created_by_kind  text NOT NULL CHECK (created_by_kind IN ('merchant', 'uhoney')),
  created_by       text NOT NULL CHECK (char_length(created_by) <= 200),
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  closed_at        timestamptz,
  CHECK (label LIKE 'm.' || merchant_id || '.%')
);
CREATE INDEX idx_merchant_lab_runs_merchant ON merchant_lab_runs (merchant_id, created_at DESC);

ALTER TABLE merchant_lab_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_lab_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON merchant_lab_runs TO merchant_app USING (merchant_id = current_merchant()) WITH CHECK (merchant_id = current_merchant());
CREATE POLICY admin_all ON merchant_lab_runs TO merchant_admin USING (true) WITH CHECK (true);
GRANT SELECT, INSERT, UPDATE ON merchant_lab_runs TO merchant_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON merchant_lab_runs TO merchant_admin;
