import type { CategoryId, CheckResult, JourneyOutcome, Severity } from "./schema.js";

/**
 * Rubric v0.2 (e-commerce first, conversion-weighted). docs/agent-readiness/product-discovery.md §0.4.
 * Changing a weight or a cap changes scores: bump RUBRIC_VERSION so old and new runs aren't compared
 * as if they were the same measurement.
 */
export const RUBRIC_VERSION = "0.2";

export interface CategoryDef { id: CategoryId; name: string; question: string }

export const CATEGORIES: CategoryDef[] = [
  { id: "A", name: "Access & policy", question: "Can agents get in, and do verified agents get through bot protection?" },
  { id: "B", name: "Discoverability", question: "Can agents find the shop and its products?" },
  { id: "C", name: "Content & offer integrity", question: "Are price, currency, stock, shipping and returns right and machine-readable?" },
  { id: "D", name: "Technical", question: "Does the site render and stay stable for automated browsers?" },
  { id: "E", name: "Navigation & search", question: "Can agents search, pick variants and add to cart?" },
  { id: "F", name: "Machine interfaces", question: "Is there a protocol door (UCP, ACP, feeds)?" },
  { id: "G", name: "Checkout entry", question: "Can a purchase be started as a guest, with clear costs?" },
  { id: "T", name: "Trust", question: "Is anything misleading agents or asking them for data they shouldn't give?" },
];

/** Category weights per archetype family. Trust (T) is a gate, not a weight. */
export const WEIGHTS: Record<"commerce" | "informational" | "saas", Partial<Record<CategoryId, number>>> = {
  commerce: { A: 25, B: 5, C: 20, D: 10, E: 15, F: 10, G: 15 },
  informational: { A: 25, B: 25, C: 35, D: 15 },
  saas: { A: 20, B: 15, C: 20, D: 10, E: 10, F: 25 },
};

export function weightFamily(archetype: string): keyof typeof WEIGHTS {
  const a = archetype.toLowerCase();
  if (a.startsWith("informational") || a.startsWith("publisher") || a.startsWith("news")) return "informational";
  if (a.startsWith("saas") || a.startsWith("developer")) return "saas";
  return "commerce";
}

/** Weight of a finding inside its category: its own weight when given, else by severity for failures, 3 for passes. */
export const SEVERITY_WEIGHT: Record<Severity, number> = { info: 1, minor: 2, major: 3, critical: 5 };
export const RESULT_VALUE: Partial<Record<CheckResult, number>> = { pass: 1, partial: 0.5, fail: 0 };

/** Caps (explainable: each one is listed in the score's `caps` when it applies). */
export const CAPS = {
  criticalInCategory: 40,
  criticalAccess: 60,
  webDoorClosed: 30,
  criticalTrust: 50,
} as const;

/** Web-door level reached by a journey outcome. */
export const OUTCOME_LEVEL: Record<JourneyOutcome, number | null> = {
  completed_purchase: 5,
  reached_checkout: 4,
  reached_checkout_login: 4,
  reached_cart: 4,
  blocked_at_checkout: 4,
  blocked_at_add_to_cart: 3,
  reached_product: 3,
  blocked_at_search: 2,
  blocked_at_entry: 0,
  not_run: null,
  error: null,
};

export const LEVEL_NAMES = ["L0 Unreachable", "L1 Reachable", "L2 Discoverable", "L3 Understandable", "L4 Actionable", "L5 Transactable"] as const;

export type ProtocolLevel = "none" | "declared" | "validated" | "verified";
