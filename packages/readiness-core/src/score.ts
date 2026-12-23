import type { Finding, ScanResult } from "./schema.js";
import {
  CAPS, CATEGORIES, OUTCOME_LEVEL, RESULT_VALUE, RUBRIC_VERSION, SEVERITY_WEIGHT, WEIGHTS, weightFamily, type ProtocolLevel,
} from "./rubric.js";
import type { CategoryId } from "./schema.js";

export interface CategoryScore {
  id: CategoryId;
  name: string;
  /** 0–100, or null when nothing in the category was tested. */
  score: number | null;
  /** Share of this category's findings that were actually tested (0–1). */
  coverage: number;
  weight: number;
  findings: number;
  failed: number;
  critical: number;
}

export interface Score {
  rubric_version: string;
  family: string;
  overall: number | null;
  /** Web door: best journey outcome (L0–L5); null if no journey ran and nothing says the site loads. */
  web_level: number | null;
  protocol_level: ProtocolLevel;
  categories: CategoryScore[];
  coverage: number;
  confidence: "high" | "medium" | "low";
  caps: string[];
  blockers: string[];
  counts: { findings: number; failed: number; critical: number; journeys: number };
}

const isTested = (f: Finding) => RESULT_VALUE[f.result] !== undefined;
const weightOf = (f: Finding) => f.weight ?? (f.result === "pass" ? 3 : SEVERITY_WEIGHT[f.severity]);
const isCriticalFail = (f: Finding) => f.severity === "critical" && f.result === "fail";
const round = (n: number) => Math.round(n);

type Evidence = { result: "pass" | "partial" | "fail"; weight: number; confidence: number };

/**
 * What the best journey proves, as weighted evidence per category. A journey is the strongest signal we
 * have (an agent actually tried), so it weighs 5 against the findings' 1–5. "reached_checkout" stops at
 * our own boundary (no payment on sites we don't own), so it counts as a pass for checkout entry.
 */
const JOURNEY_EVIDENCE: Record<string, Partial<Record<CategoryId, Evidence["result"]>>> = {
  completed_purchase: { A: "pass", E: "pass", G: "pass" },
  reached_checkout: { A: "pass", E: "pass", G: "pass" },
  reached_checkout_login: { A: "pass", E: "pass", G: "partial" },
  blocked_at_checkout: { A: "pass", E: "pass", G: "fail" },
  reached_cart: { A: "pass", E: "pass", G: "partial" },
  blocked_at_add_to_cart: { A: "pass", E: "fail" },
  reached_product: { A: "pass", E: "partial" },
  blocked_at_search: { A: "pass", E: "fail" },
  blocked_at_entry: { A: "fail" },
};
const JOURNEY_WEIGHT = 5;
const JOURNEY_CONFIDENCE = 0.9;

export function journeyEvidence(journeys: ScanResult["journeys"]): Partial<Record<CategoryId, Evidence>> {
  const best = [...journeys]
    .filter((j) => OUTCOME_LEVEL[j.outcome] !== null && j.door !== "protocol")
    .sort((a, b) => OUTCOME_LEVEL[b.outcome]! - OUTCOME_LEVEL[a.outcome]!)[0];
  if (!best) return {};
  const out: Partial<Record<CategoryId, Evidence>> = {};
  for (const [cat, result] of Object.entries(JOURNEY_EVIDENCE[best.outcome] ?? {})) {
    out[cat as CategoryId] = { result: result!, weight: JOURNEY_WEIGHT, confidence: JOURNEY_CONFIDENCE };
  }
  return out;
}

/**
 * The only place scores come from: a pure function of the submitted findings and journeys under the
 * current rubric. Runs scored by different rubric versions say so in `rubric_version`.
 */
export function scoreScan(scan: Pick<ScanResult, "archetype" | "findings" | "journeys" | "static" | "protocol">): Score {
  const family = weightFamily(scan.archetype);
  const weights = WEIGHTS[family];
  const caps: string[] = [];
  const fromJourney = journeyEvidence(scan.journeys);

  const categories: CategoryScore[] = CATEGORIES.map((c) => {
    const all = scan.findings.filter((f) => f.category === c.id && f.result !== "not_applicable");
    const tested = all.filter(isTested);
    let num = 0;
    let den = 0;
    for (const f of tested) {
      const w = weightOf(f) * f.confidence;
      num += w * RESULT_VALUE[f.result]!;
      den += w;
    }
    const j = fromJourney[c.id];
    if (j) {
      num += j.weight * j.confidence * RESULT_VALUE[j.result]!;
      den += j.weight * j.confidence;
    }
    let score = den > 0 ? (100 * num) / den : null;
    const critical = tested.filter(isCriticalFail).length;
    // Caps are listed whenever they apply, even if the score is already below them.
    if (score !== null && critical > 0) {
      score = Math.min(score, CAPS.criticalInCategory);
      caps.push(`${c.id}: critical failure caps ${c.name} at ${CAPS.criticalInCategory}`);
    }
    return {
      id: c.id, name: c.name, score: score === null ? null : round(score),
      coverage: all.length ? tested.length / all.length : 0,
      weight: weights[c.id] ?? 0, findings: all.length, failed: tested.filter((f) => f.result === "fail").length, critical,
    };
  });

  // Overall: weighted mean of scored categories that carry weight in this family.
  let num = 0;
  let den = 0;
  for (const c of categories) if (c.score !== null && c.weight > 0) { num += c.weight * c.score; den += c.weight; }
  let overall = den > 0 ? num / den : null;

  // Web door from journeys (best outcome wins; journeys are alternatives, not a chain).
  const levels = scan.journeys.map((j) => OUTCOME_LEVEL[j.outcome]).filter((l): l is number => l !== null);
  let web_level: number | null = levels.length ? Math.max(...levels) : null;
  if (web_level === null) {
    const statuses = Object.values(scan.static.home_status_by_ua ?? {});
    if (statuses.some((s) => s === 200)) web_level = 1;
  }

  const protocol_level: ProtocolLevel = scan.protocol.ucp && scan.protocol.ucp !== "none"
    ? scan.protocol.ucp
    : scan.protocol.acp && scan.protocol.acp !== "none"
      ? scan.protocol.acp
      : scan.static.ucp || scan.static.acp ? "declared" : "none";

  const capAt = (limit: number, why: string) => {
    if (overall !== null) overall = Math.min(overall, limit);
    caps.push(why);
  };
  if (categories.find((c) => c.id === "A")!.critical > 0) capAt(CAPS.criticalAccess, `Critical access failure caps the overall score at ${CAPS.criticalAccess}`);
  if (web_level === 0) capAt(CAPS.webDoorClosed, `Web door closed (journeys blocked at entry) caps the overall score at ${CAPS.webDoorClosed}`);
  if (categories.find((c) => c.id === "T")!.critical > 0) capAt(CAPS.criticalTrust, `Critical trust failure caps the overall score at ${CAPS.criticalTrust}`);

  const weighted = categories.filter((c) => c.weight > 0);
  const coverage = weighted.length ? weighted.reduce((s, c) => s + c.coverage * c.weight, 0) / weighted.reduce((s, c) => s + c.weight, 0) : 0;
  const tested = scan.findings.filter(isTested);
  const meanConf = tested.length ? tested.reduce((s, f) => s + f.confidence, 0) / tested.length : 0;
  const confidence = coverage >= 0.7 && meanConf >= 0.8 && scan.journeys.length > 0 ? "high" : coverage >= 0.4 && meanConf >= 0.6 ? "medium" : "low";

  const blockers = [...new Set(scan.journeys.flatMap((j) => j.blockers))];
  return {
    rubric_version: RUBRIC_VERSION, family, overall: overall === null ? null : round(overall), web_level, protocol_level,
    categories, coverage: Math.round(coverage * 100) / 100, confidence, caps, blockers,
    counts: { findings: scan.findings.length, failed: tested.filter((f) => f.result === "fail").length, critical: tested.filter(isCriticalFail).length, journeys: scan.journeys.length },
  };
}
