-- Training dataset (Phase 1, C): the flat feature vector of each scored visit, built from the same
-- evidence the scorer reads (packages/detection/src/features.ts), with its version. The nightly
-- dataset export reads these.
ALTER TABLE visit_scores ADD COLUMN features jsonb, ADD COLUMN feature_version text;
