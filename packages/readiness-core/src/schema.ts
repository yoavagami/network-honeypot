import { z } from "zod";

/**
 * ScanResult v1: what a runner (a Claude Code session today, a cloud runner later) submits for one
 * scan of one site. The server stores it and recomputes every score from the findings (score.ts);
 * it never trusts numbers a runner sends. See docs/agent-readiness/product-discovery.md §0.6.
 *
 * Kept free of uHoney imports so the readiness module can move to its own service.
 */

export const SCAN_RESULT_SCHEMA = "readiness.scan_result/1" as const;

/** Hostname as typed in a browser: lower-case, no scheme, port or path. */
export const HOST_RE = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;
/** Evidence keys are assigned by the server when a run is opened (ev_…), or by the runner within its run. */
export const EVIDENCE_KEY_RE = /^[A-Za-z0-9._-]{1,80}$/;

const text = (max: number) => z.string().trim().max(max);

export const CATEGORY_IDS = ["A", "B", "C", "D", "E", "F", "G", "T"] as const;
export type CategoryId = (typeof CATEGORY_IDS)[number];

export const SEVERITIES = ["info", "minor", "major", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const RESULTS = ["pass", "partial", "fail", "not_applicable", "not_tested"] as const;
export type CheckResult = (typeof RESULTS)[number];

/** Which way an agent comes in: the protocol door (UCP/ACP), or the web door by fetch or by browser. */
export const DOORS = ["web", "fetch", "browser", "protocol"] as const;

/**
 * How far a journey got, best first. Every outcome maps to a web-door level (rubric.ts).
 * A runner that stops at the checkout entry by policy reports reached_checkout / reached_checkout_login.
 */
export const JOURNEY_OUTCOMES = [
  "completed_purchase",
  "reached_checkout",
  "reached_checkout_login",
  "reached_cart",
  "blocked_at_checkout",
  "blocked_at_add_to_cart",
  "reached_product",
  "blocked_at_search",
  "blocked_at_entry",
  "not_run",
  "error",
] as const;
export type JourneyOutcome = (typeof JOURNEY_OUTCOMES)[number];

export const findingSchema = z.object({
  check_id: z.string().regex(/^[A-Z]\.[a-z0-9_]+(\.[a-z0-9_]+)*$/, "check ids look like C.offer.currency_matches_visible"),
  category: z.enum(CATEGORY_IDS),
  severity: z.enum(SEVERITIES),
  result: z.enum(RESULTS),
  /** Importance 1–5 when the check passes; defaults by severity otherwise (rubric.ts). */
  weight: z.number().int().min(1).max(5).optional(),
  door: z.enum(DOORS).optional(),
  url: text(500).default(""),
  test_performed: text(1000).default(""),
  expected: text(1000).default(""),
  actual: text(2000).default(""),
  impact: text(1000).default(""),
  recommendation: text(2000).default(""),
  confidence: z.number().min(0).max(1).default(0.8),
  conversion_lever: text(80).nullish(),
  evidence: z.array(z.string().regex(EVIDENCE_KEY_RE)).max(20).default([]),
});
export type Finding = z.infer<typeof findingSchema>;

export const journeySchema = z.object({
  key: z.string().regex(/^[a-z0-9_-]{1,40}$/).default("main"),
  task: text(500),
  outcome: z.enum(JOURNEY_OUTCOMES),
  door: z.enum(DOORS).default("browser"),
  steps: z.number().int().min(0).max(500).nullish(),
  stop_reason: text(500).nullish(),
  blockers: z.array(z.string().regex(/^[a-z0-9_]{1,60}$/)).max(30).default([]),
  /** Runs of the same task (pass rate = passed / runs). One by default. */
  runs: z.number().int().min(1).max(20).default(1),
  passed: z.number().int().min(0).max(20).nullish(),
  evidence: z.array(z.string().regex(EVIDENCE_KEY_RE)).max(60).default([]),
});
export type Journey = z.infer<typeof journeySchema>;

/** Request-based checks, kept as reported (shown in the report, also read for the protocol door). */
export const staticSchema = z
  .object({
    home_status_by_ua: z.record(z.string().max(20), z.number().int().nullable()).optional(),
    robots_ai_agents: z.array(z.string().max(60)).max(40).optional(),
    llms_txt: z.boolean().optional(),
    ucp: z.boolean().optional(),
    acp: z.boolean().optional(),
    markdown_negotiation: z.boolean().optional(),
    mcp_json: z.boolean().optional(),
    sitemap: z.boolean().optional(),
    /** Shop platform when the runner could tell (shopify, woocommerce, magento, bigcommerce, custom). */
    platform: z.string().toLowerCase().max(40).optional(),
  })
  .passthrough();

export const scanResultSchema = z.object({
  schema: z.literal(SCAN_RESULT_SCHEMA),
  site: z.string().toLowerCase().regex(HOST_RE, "site must be a hostname like www.example.com"),
  archetype: text(80).default("commerce"),
  depth: z.enum(["quick", "standard", "deep", "transaction"]).default("standard"),
  agent: z.object({ id: z.string().regex(/^[a-z0-9-]{1,40}$/), model: text(80).nullish() }),
  runner: z.object({
    kind: z.enum(["local", "cloud"]),
    operator: text(80),
    version: text(40).nullish(),
    rubric_version: text(20).nullish(),
  }),
  started_at: z.string().datetime({ offset: true }).nullish(),
  finished_at: z.string().datetime({ offset: true }).nullish(),
  /** Free-text summary for the report header. The server never parses it. */
  summary: text(2000).nullish(),
  static: staticSchema.default({}),
  journeys: z.array(journeySchema).max(50).default([]),
  findings: z.array(findingSchema).max(500),
  /** Optional protocol-door result from a validation step (not from static presence). */
  protocol: z
    .object({ ucp: z.enum(["none", "declared", "validated", "verified"]).optional(), acp: z.enum(["none", "declared", "validated", "verified"]).optional() })
    .default({}),
  /** Set by the backfill of runs captured before the ingestion endpoint existed. */
  beta: z.boolean().default(false),
});
export type ScanResult = z.infer<typeof scanResultSchema>;
export type ScanResultInput = z.input<typeof scanResultSchema>;

export function parseScanResult(input: unknown) {
  return scanResultSchema.safeParse(input);
}
