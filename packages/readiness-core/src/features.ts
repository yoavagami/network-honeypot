/**
 * Everything a plan can switch on or limit. Today every merchant is on the free beta plan with all of it on;
 * splitting free and paid later is a plan edit (Admin → Agent readiness → Plans), not a code change.
 *
 * What a merchant gets = these defaults, then their plan's `limits`, then their own `overrides`
 * (readiness.plans / readiness.entitlements). The server checks it on every gated request; the
 * dashboard only mirrors it.
 */

export type FeatureValue = boolean | number | null;

export interface FeatureDef {
  key: string;
  label: string;
  description: string;
  group: "Scores" | "Fix with AI" | "Scans" | "Sharing" | "Retention";
  /** switch: on/off. limit: a number, or null for unlimited. */
  kind: "switch" | "limit";
  default: FeatureValue;
  /** Shown in the dashboard but not built yet. */
  planned?: boolean;
}

export const FEATURES: FeatureDef[] = [
  { key: "found_bought_scores", group: "Scores", kind: "switch", default: true, label: "Found and Bought scores", description: "The two headline questions: can AI engines find the products, and can an agent buy." },
  { key: "fix_with_ai", group: "Fix with AI", kind: "switch", default: true, label: "Fix with AI", description: "Select gaps and copy a ready prompt for an AI coding assistant." },
  { key: "fix_max_selected", group: "Fix with AI", kind: "limit", default: null, label: "Fixes per prompt", description: "How many gaps one prompt may include (empty: no limit)." },
  { key: "fix_recipes_platform", group: "Fix with AI", kind: "switch", default: true, label: "Platform-specific instructions", description: "Shopify and WooCommerce steps in each fix, besides the generic ones." },
  { key: "fix_checklist", group: "Fix with AI", kind: "switch", default: true, label: "Settings and programs checklist", description: "Step-by-step instructions for fixes outside the code (bot protection, shop settings, Merchant Center)." },
  { key: "verify_fixes", group: "Fix with AI", kind: "switch", default: true, planned: true, label: "Verify fixes", description: "Re-test only the selected fixes and show before/after." },
  { key: "verify_per_month", group: "Fix with AI", kind: "limit", default: null, planned: true, label: "Verifications per month", description: "Empty: no limit." },
  { key: "scan_requests_per_month", group: "Scans", kind: "limit", default: 20, label: "Scan requests per month", description: "Scans a merchant can request from the dashboard." },
  { key: "executive_report", group: "Sharing", kind: "switch", default: true, planned: true, label: "Executive report", description: "A one-page summary to forward." },
  { key: "badge", group: "Sharing", kind: "switch", default: true, planned: true, label: "Score badge", description: "An embeddable badge with the current score." },
  { key: "history_days", group: "Retention", kind: "limit", default: 365, label: "History (days)", description: "How far back runs are kept visible." },
  { key: "evidence_days", group: "Retention", kind: "limit", default: 90, label: "Evidence (days)", description: "How long screenshots and text evidence are kept." },
];

export const FEATURE_KEYS = new Set(FEATURES.map((f) => f.key));

export type Entitlements = Record<string, unknown>;

/** Defaults, then plan limits, then per-merchant overrides. Unknown keys (agents, max_depth, …) pass through. */
export function resolveEntitlements(planLimits: Record<string, unknown> | null | undefined, overrides?: Record<string, unknown> | null): Entitlements {
  const out: Entitlements = Object.fromEntries(FEATURES.map((f) => [f.key, f.default]));
  return { ...out, ...(planLimits ?? {}), ...(overrides ?? {}) };
}

/** uHoney staff see everything, unlimited. */
export const ADMIN_ENTITLEMENTS: Entitlements = Object.fromEntries(FEATURES.map((f) => [f.key, f.kind === "switch" ? true : null]));

export const can = (e: Entitlements, key: string): boolean => e[key] === true;
/** A number, or null for unlimited. */
export const limitOf = (e: Entitlements, key: string): number | null => (typeof e[key] === "number" ? (e[key] as number) : null);

/** Checks a plan's limits or a merchant's overrides against the feature list; returns problems, empty when fine. */
export function validateLimits(limits: Record<string, unknown>): string[] {
  const problems: string[] = [];
  for (const [k, v] of Object.entries(limits)) {
    const def = FEATURES.find((f) => f.key === k);
    if (!def) continue;
    if (def.kind === "switch" && typeof v !== "boolean") problems.push(`${k} must be true or false`);
    if (def.kind === "limit" && v !== null && !(typeof v === "number" && Number.isInteger(v) && v >= 0)) problems.push(`${k} must be a whole number or empty`);
  }
  return problems;
}
