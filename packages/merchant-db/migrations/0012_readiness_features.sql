-- Agent readiness phase 1: every plan feature written out on the free beta plan (all on, no limits), so the
-- Plans page shows real values. The feature list lives in packages/readiness-core/src/features.ts; a key
-- missing from a plan falls back to its default there. Splitting free and paid later is a plan edit.
UPDATE readiness.plans
SET limits = limits || '{
  "found_bought_scores": true,
  "fix_with_ai": true,
  "fix_max_selected": null,
  "fix_recipes_platform": true,
  "fix_checklist": true,
  "verify_fixes": true,
  "verify_per_month": null,
  "executive_report": true,
  "badge": true
}'::jsonb
WHERE plan_id = 'free_beta';
