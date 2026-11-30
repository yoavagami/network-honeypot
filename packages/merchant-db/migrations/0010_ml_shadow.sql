-- ML model in shadow (docs/ML.md). Everything here is empty until ML is switched on: with ML_ENABLED unset
-- nothing writes these columns and nothing reads them.

-- Admin switches, one row. scoring: score visits and Pay with the model; api: also return the score in
-- /v1/assess and webhooks (only while scoring is on); version: the model bundle to load.
CREATE TABLE ml_settings (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  scoring     boolean NOT NULL DEFAULT false,
  api         boolean NOT NULL DEFAULT false,
  version     text CHECK (version ~ '^m-[0-9]{8}-[0-9a-f]{8}$'),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  updated_by  text CHECK (char_length(updated_by) <= 100)
);
INSERT INTO ml_settings (id) VALUES (true);
GRANT SELECT ON ml_settings TO merchant_app;
GRANT SELECT, INSERT, UPDATE ON ml_settings TO merchant_admin;

-- The model's opinion of each visit, from the stored whole-visit features. Never read by decisions.
ALTER TABLE merchant_visits
  ADD COLUMN model_version       text,
  ADD COLUMN model_score         real,     -- P(automated)
  ADD COLUMN model_p_non_browser real,     -- P(automation without a browser), if automated
  ADD COLUMN model_agent         text,     -- which browser agent (or 'unknown'), if automated
  ADD COLUMN model_location      text,     -- local / cloud browser, if automated
  ADD COLUMN model_reasons       jsonb,    -- top features and their contributions
  ADD COLUMN model_scored_at     timestamptz;

-- The feature vector as it was at Pay (what a decision at Pay can know), and the model's score of it.
ALTER TABLE assessments
  ADD COLUMN features_at_pay  jsonb,
  ADD COLUMN feature_version  text,
  ADD COLUMN model_at_pay     jsonb;
