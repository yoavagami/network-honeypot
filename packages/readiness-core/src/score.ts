import type { Finding, ScanResult } from "./schema.js";
import {
  CAPS, CATEGORIES, GROUPS, OUTCOME_LEVEL, RESULT_VALUE, RUBRIC_VERSION, SEVERITY_WEIGHT, WEIGHTS, isInfoOnly, weightFamily, type ProtocolLevel,
} from "./rubric.js";
import type { CategoryId } from "./schema.js";

/** One piece of evidence behind a category score, for the "how was this calculated" view. */
export interface ScoreItem {
  source: "finding" | "journey";
  /** finding: index in scan.findings; journey: the journey's outcome. */
  ref: number | string;
  label: string;
  result: "pass" | "partial" | "fail";
  /** Effective weight: check weight × confidence. */
  weight: number;
  /** 0, 0.5 or 1. */
  value: number;
}

export interface CategoryScore {
  id: CategoryId;
  name: string;
  /** Evidence and its weight; the category score is the weighted mean of `value` (× 100), then capped. */
  items: ScoreItem[];
  /** Score before a cap, when one applied. */
  uncapped: number | null;
  /** Overall points this category would add if it reached 100 (0 when untested or already 100). */
  points_available: number;
  /** 0–100, or null when nothing in the category was tested. */
  score: number | null;
  /** Share of this category's findings that were actually tested (0–1). */
  coverage: number;
  weight: number;
  findings: number;
  failed: number;
  critical: number;
}

/** One of the two headline questions (rubric GROUPS): a weighted mean of its categories, then its own caps. */
export interface GroupScore {
  id: "found" | "bought";
  label: string;
  question: string;
  score: number | null;
  uncapped: number | null;
  caps: string[];
  categories: Array<{ id: CategoryId; weight: number; score: number | null }>;
  /** This score if every failed or partly passed check in these categories passed (null when nothing to fix). */
  potential: number | null;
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
  /** Found and Bought (commerce sites; null otherwise). */
  found: GroupScore | null;
  bought: GroupScore | null;
  /** Findings that count for nothing (rubric INFO_ONLY), by index in scan.findings. */
  info_only: number[];
  /**
   * For each failed or partial finding (by index in scan.findings): points gained if it passed, overall
   * and on each headline question.
   */
  gains: Array<{ finding: number; check_id: string; category: CategoryId; gain: number; found_gain: number; bought_gain: number }>;
}

const isTested = (f: Finding) => RESULT_VALUE[f.result] !== undefined && !isInfoOnly(f.check_id);
const weightOf = (f: Finding) => f.weight ?? (f.result === "pass" ? 3 : SEVERITY_WEIGHT[f.severity]);
const isCriticalFail = (f: Finding) => f.severity === "critical" && f.result === "fail";
const round = (n: number) => Math.round(n);
const round2 = (n: number) => Math.round(n * 100) / 100;

type Evidence = { result: "pass" | "partial" | "fail"; weight: number; confidence: number; outcome: string };

/**
 * What the best journey proves, as weighted evidence per category. A journey is the strongest signal we
 * have (an agent actually tried), so it weighs 5 against the findings' 1–5. "reached_checkout" stops at
 * our own boundary (no payment on sites we don't own), so it counts as a pass for checkout entry.
 */
export const JOURNEY_EVIDENCE: Record<string, Partial<Record<CategoryId, Evidence["result"]>>> = {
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
export const JOURNEY_WEIGHT = 5;
const JOURNEY_CONFIDENCE = 0.9;

export function journeyEvidence(journeys: ScanResult["journeys"]): Partial<Record<CategoryId, Evidence>> {
  const best = [...journeys]
    .filter((j) => OUTCOME_LEVEL[j.outcome] !== null && j.door !== "protocol")
    .sort((a, b) => OUTCOME_LEVEL[b.outcome]! - OUTCOME_LEVEL[a.outcome]!)[0];
  if (!best) return {};
  const out: Partial<Record<CategoryId, Evidence>> = {};
  for (const [cat, result] of Object.entries(JOURNEY_EVIDENCE[best.outcome] ?? {})) {
    out[cat as CategoryId] = { result: result!, weight: JOURNEY_WEIGHT, confidence: JOURNEY_CONFIDENCE, outcome: best.outcome };
  }
  return out;
}

/**
 * The only place scores come from: a pure function of the submitted findings and journeys under the
 * current rubric. Runs scored by different rubric versions say so in `rubric_version`.
 */
type ScanInput = Pick<ScanResult, "archetype" | "findings" | "journeys" | "static" | "protocol">;

export function scoreScan(scan: ScanInput): Score {
  const base = computeScore(scan);
  // What fixing each failed check is worth: rescore with that one check passing (caps included).
  const gains: Score["gains"] = [];
  scan.findings.forEach((f, i) => {
    if (f.result !== "fail" && f.result !== "partial") return;
    const fixed = { ...scan, findings: scan.findings.map((g, j) => (j === i ? { ...g, result: "pass" as const } : g)) };
    if (isInfoOnly(f.check_id)) return;
    const after = computeScore(fixed);
    if (after.overall === null || base.overall === null) return;
    const delta = (a: GroupScore | null, b: GroupScore | null) => (a?.score != null && b?.score != null ? Math.max(0, a.score - b.score) : 0);
    gains.push({
      finding: i, check_id: f.check_id, category: f.category, gain: Math.max(0, after.overall - base.overall),
      found_gain: delta(after.found, base.found), bought_gain: delta(after.bought, base.bought),
    });
  });
  gains.sort((a, b) => b.gain - a.gain || b.bought_gain + b.found_gain - (a.bought_gain + a.found_gain));
  // Each headline question if everything fixable in its categories passed: "fix all of these → N".
  for (const g of [base.found, base.bought]) {
    if (!g) continue;
    const cats = new Set(g.categories.map((c) => c.id));
    const open = (f: Finding) => cats.has(f.category) && (f.result === "fail" || f.result === "partial") && !isInfoOnly(f.check_id);
    if (!scan.findings.some(open)) continue;
    const fixed = computeScore({ ...scan, findings: scan.findings.map((f) => (open(f) ? { ...f, result: "pass" as const } : f)) });
    g.potential = (g.id === "found" ? fixed.found : fixed.bought)?.score ?? null;
  }
  return { ...base, gains };
}

function computeScore(scan: ScanInput): Omit<Score, "gains"> {
  const family = weightFamily(scan.archetype);
  const weights = WEIGHTS[family];
  const caps: string[] = [];
  const fromJourney = journeyEvidence(scan.journeys);

  const categories: CategoryScore[] = CATEGORIES.map((c) => {
    const all = scan.findings.filter((f) => f.category === c.id && f.result !== "not_applicable" && !isInfoOnly(f.check_id));
    const tested = all.filter(isTested);
    const items: ScoreItem[] = [];
    scan.findings.forEach((f, i) => {
      if (f.category !== c.id || !isTested(f)) return;
      items.push({ source: "finding", ref: i, label: f.check_id, result: f.result as ScoreItem["result"], weight: round2(weightOf(f) * f.confidence), value: RESULT_VALUE[f.result]! });
    });
    const j = fromJourney[c.id];
    if (j) items.push({ source: "journey", ref: j.outcome, label: j.outcome, result: j.result, weight: round2(j.weight * j.confidence), value: RESULT_VALUE[j.result]! });
    const den = items.reduce((n, it) => n + it.weight, 0);
    const num = items.reduce((n, it) => n + it.weight * it.value, 0);
    let score = den > 0 ? (100 * num) / den : null;
    const uncapped = score === null ? null : round(score);
    const critical = tested.filter(isCriticalFail).length;
    // Caps are listed whenever they apply, even if the score is already below them.
    if (score !== null && critical > 0) {
      score = Math.min(score, CAPS.criticalInCategory);
      caps.push(`${c.id}: critical failure caps ${c.name} at ${CAPS.criticalInCategory}`);
    }
    return {
      id: c.id, name: c.name, items, uncapped, points_available: 0, score: score === null ? null : round(score),
      coverage: all.length ? tested.length / all.length : 0,
      weight: weights[c.id] ?? 0, findings: all.length, failed: tested.filter((f) => f.result === "fail").length, critical,
    };
  });

  // Overall: weighted mean of scored categories that carry weight in this family.
  let num = 0;
  let den = 0;
  for (const c of categories) if (c.score !== null && c.weight > 0) { num += c.weight * c.score; den += c.weight; }
  let overall = den > 0 ? num / den : null;
  for (const c of categories) {
    if (c.score !== null && c.weight > 0 && den > 0) c.points_available = Math.round((c.weight * (100 - c.score)) / den);
  }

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

  // The two headline questions. Access and trust caps work as they do overall; a closed web door caps Bought only.
  const accessCritical = categories.find((c) => c.id === "A")!.critical > 0;
  const trustCritical = categories.find((c) => c.id === "T")!.critical > 0;
  const group = (id: "found" | "bought"): GroupScore => {
    const g = GROUPS.find((x) => x.id === id)!;
    const cats = Object.entries(g.weights).map(([cid, w]) => ({ id: cid as CategoryId, weight: w!, score: categories.find((c) => c.id === cid)!.score }));
    let n = 0;
    let d = 0;
    for (const c of cats) if (c.score !== null) { n += c.weight * c.score; d += c.weight; }
    let gs = d > 0 ? n / d : null;
    const uncapped = gs === null ? null : round(gs);
    const gcaps: string[] = [];
    const cap = (limit: number, why: string) => { if (gs !== null) gs = Math.min(gs, limit); gcaps.push(why); };
    if (accessCritical) cap(CAPS.criticalAccess, `Critical access failure caps ${g.label} at ${CAPS.criticalAccess}`);
    if (id === "bought" && web_level === 0) cap(CAPS.webDoorClosed, `Web door closed caps ${g.label} at ${CAPS.webDoorClosed}`);
    if (id === "bought" && trustCritical) cap(CAPS.criticalTrust, `Critical trust failure caps ${g.label} at ${CAPS.criticalTrust}`);
    return { id, label: g.label, question: g.question, score: gs === null ? null : round(gs), uncapped, caps: gcaps, categories: cats, potential: null };
  };
  const commerce = family === "commerce";
  const info_only = scan.findings.flatMap((f, i) => (isInfoOnly(f.check_id) ? [i] : []));

  const blockers = [...new Set(scan.journeys.flatMap((j) => j.blockers))];
  return {
    rubric_version: RUBRIC_VERSION, family, overall: overall === null ? null : round(overall), web_level, protocol_level,
    found: commerce ? group("found") : null, bought: commerce ? group("bought") : null, info_only,
    categories, coverage: Math.round(coverage * 100) / 100, confidence, caps, blockers,
    counts: { findings: scan.findings.length, failed: tested.filter((f) => f.result === "fail").length, critical: tested.filter(isCriticalFail).length, journeys: scan.journeys.length },
  };
}
