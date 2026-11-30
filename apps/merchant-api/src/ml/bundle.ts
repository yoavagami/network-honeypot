import { readFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";

/**
 * Model bundle scorer: a line-by-line port of uhoney-ml's reference scorer (uhoney-ml
 * src/uhoney_ml/bundle.py, contract in its docs/MODEL_BUNDLE.md). A bundle is a folder:
 *   model.json            version, status, feature_version, ordered feature names, heads
 *   L1.json … L3b.json    LightGBM's own JSON dump per head (trees)
 *   parity.json           sample inputs with the exact outputs this scorer must reproduce
 * Pure and synchronous; no native code. loadBundle() refuses a bundle that fails its parity cases.
 */

export const BUNDLE_SCHEMA = "uhoney-model/1";
const ZERO = 1e-35; // LightGBM's kZeroThreshold
export const VERSION_RE = /^m-\d{8}-[0-9a-f]{8}$/;

type Node = {
  leaf_value?: number;
  split_feature?: number; threshold?: number; decision_type?: string; default_left?: boolean; missing_type?: string;
  internal_value?: number; left_child?: Node; right_child?: Node;
};
interface Dump { num_tree_per_iteration?: number; feature_names: string[]; tree_info: Array<{ tree_index: number; tree_structure: Node }> }
type Calibration = { method: "none" } | { method: "platt"; a: number; b: number } | { method: "isotonic"; x: number[]; y: number[] };
interface HeadSpec { file: string; classes: Array<string | number>; calibration?: Calibration; unknown_threshold?: number; thresholds?: unknown }
export interface BundleMeta {
  schema: string; version: string; status: "shadow" | "candidate" | "production"; feature_version: string;
  features: string[]; heads: Record<string, HeadSpec>; created_at?: string; trained_on?: Record<string, unknown>;
}
export interface Bundle { dir: string; meta: BundleMeta; dumps: Record<string, Dump> }

export interface ModelReason { feature: string; value: number | null; contribution: number }
export interface ModelScore {
  version: string;
  p_automated?: number;
  reasons?: ModelReason[];
  p_non_browser?: number;
  agent?: string;
  agent_p?: number;
  location?: string;
  location_p?: number;
}

function goLeft(n: Node, x: number): boolean {
  if ((n.decision_type ?? "<=") !== "<=") throw new Error("categorical splits are not supported");
  const missing = n.missing_type ?? "None";
  if (Number.isNaN(x)) {
    if (missing === "NaN") return Boolean(n.default_left);
    x = 0;
  }
  if (missing === "Zero" && Math.abs(x) <= ZERO) return Boolean(n.default_left);
  return x <= (n.threshold as number);
}

function walk(root: Node, x: number[], contrib: number[] | null): number {
  let node = root;
  while (node.leaf_value === undefined) {
    const child = goLeft(node, x[node.split_feature!]!) ? node.left_child! : node.right_child!;
    if (contrib) {
      const cv = child.leaf_value !== undefined ? child.leaf_value : child.internal_value!;
      contrib[node.split_feature!]! += cv - node.internal_value!;
    }
    node = child;
  }
  return node.leaf_value;
}

export function rawScores(d: Dump, x: number[], withContrib = false): { raw: number[]; contribs: number[][] | null } {
  const k = d.num_tree_per_iteration ?? 1;
  const nf = d.feature_names.length;
  const raw = new Array<number>(k).fill(0);
  const contribs = withContrib ? Array.from({ length: k }, () => new Array<number>(nf + 1).fill(0)) : null;
  for (const t of d.tree_info) {
    const c = t.tree_index % k;
    const root = t.tree_structure;
    if (contribs) contribs[c]![nf]! += root.leaf_value !== undefined ? root.leaf_value : root.internal_value!;
    raw[c]! += walk(root, x, contribs ? contribs[c]! : null);
  }
  return { raw, contribs };
}

const sigmoid = (m: number) => 1 / (1 + Math.exp(-m));

function interp(p: number, xs: number[], ys: number[]): number {
  if (!xs.length) return p;
  if (p <= xs[0]!) return ys[0]!;
  if (p >= xs[xs.length - 1]!) return ys[ys.length - 1]!;
  let i = 1;
  while (xs[i]! < p) i++;
  const x0 = xs[i - 1]!, x1 = xs[i]!, y0 = ys[i - 1]!, y1 = ys[i]!;
  return x1 === x0 ? y1 : y0 + ((p - x0) * (y1 - y0)) / (x1 - x0);
}

export function calibrate(cal: Calibration | undefined, m: number): number {
  if (!cal || cal.method === "none") return sigmoid(m);
  if (cal.method === "platt") return sigmoid(cal.a * m + cal.b);
  return interp(sigmoid(m), cal.x, cal.y);
}

function softmax(v: number[]): number[] {
  const mx = Math.max(...v);
  const e = v.map((a) => Math.exp(a - mx));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((a) => a / s);
}

function headOutput(h: HeadSpec, d: Dump, x: number[], withContrib = false) {
  const { raw, contribs } = rawScores(d, x, withContrib);
  let probs: number[];
  let p: number | undefined;
  if (raw.length === 1) {
    p = calibrate(h.calibration, raw[0]!);
    probs = [1 - p, p];
  } else probs = softmax(raw);
  let i = 0;
  for (let j = 1; j < probs.length; j++) if (probs[j]! > probs[i]!) i = j;
  const topP = probs[i]!;
  const label = topP >= (h.unknown_threshold ?? 0) ? String(h.classes[i]) : "unknown";
  return { p, probs, topP, label, contrib: contribs ? contribs[0]! : null };
}

function reasons(features: string[], x: number[], contrib: number[], top = 5): ModelReason[] {
  const idx = features.map((_, i) => i).sort((a, b) => Math.abs(contrib[b]!) - Math.abs(contrib[a]!) || a - b).slice(0, top);
  return idx.filter((i) => contrib[i] !== 0).map((i) => ({
    feature: features[i]!, value: Number.isNaN(x[i]!) ? null : x[i]!, contribution: Math.round(contrib[i]! * 1e6) / 1e6,
  }));
}

/** Score one visit's feature object (keys as visitFeatures() emits them). Missing keys are "not measured". */
export function scoreFeatures(b: Bundle, features: Record<string, unknown> | null | undefined): ModelScore {
  const f = features ?? {};
  const x = b.meta.features.map((k) => { const v = f[k]; return typeof v === "number" && Number.isFinite(v) ? v : Number.NaN; });
  const out: ModelScore = { version: b.meta.version };
  const heads = b.meta.heads;
  if (heads.L1) {
    const h = headOutput(heads.L1, b.dumps.L1!, x, true);
    out.p_automated = h.p!;
    out.reasons = reasons(b.meta.features, x, h.contrib!);
  }
  if (heads.L2) out.p_non_browser = headOutput(heads.L2, b.dumps.L2!, x).p!;
  if (heads.L3) { const h = headOutput(heads.L3, b.dumps.L3!, x); out.agent = h.label; out.agent_p = h.topP; }
  if (heads.L3b) { const h = headOutput(heads.L3b, b.dumps.L3b!, x); out.location = h.label; out.location_p = h.topP; }
  return out;
}

/** Load and verify a bundle folder. Throws with a plain reason when anything is off. */
export function loadBundle(dir: string, featureVersion: string): Bundle {
  const meta = JSON.parse(readFileSync(path.join(dir, "model.json"), "utf8")) as BundleMeta;
  if (meta.schema !== BUNDLE_SCHEMA) throw new Error(`unsupported bundle schema ${meta.schema}`);
  if (!VERSION_RE.test(meta.version)) throw new Error(`bad bundle version ${meta.version}`);
  if (meta.feature_version !== featureVersion) throw new Error(`bundle features ${meta.feature_version}, this uHoney computes ${featureVersion}`);
  const dumps: Record<string, Dump> = {};
  for (const [name, h] of Object.entries(meta.heads)) {
    if (!/^[A-Za-z0-9]+\.json$/.test(h.file)) throw new Error(`bad head file ${h.file}`);
    dumps[name] = JSON.parse(readFileSync(path.join(dir, h.file), "utf8")) as Dump;
    if (dumps[name]!.feature_names.length !== meta.features.length) throw new Error(`${name}: feature count differs from model.json`);
  }
  const b: Bundle = { dir, meta, dumps };
  checkParity(b);
  return b;
}

/** Every parity case must reproduce uhoney-ml's output (which export already checked against LightGBM). */
export function checkParity(b: Bundle): number {
  const file = path.join(b.dir, "parity.json");
  if (!existsSync(file)) throw new Error("bundle has no parity.json");
  const p = JSON.parse(readFileSync(file, "utf8")) as { tolerance?: number; cases: Array<{ features: Record<string, number>; expected: ModelScore }> };
  const tol = Math.max(p.tolerance ?? 1e-9, 1e-9);
  const close = (a: number | undefined, e: number | undefined, what: string) => {
    if (a === undefined && e === undefined) return;
    if (a === undefined || e === undefined || Math.abs(a - e) > tol) throw new Error(`parity: ${what} ${a} != ${e}`);
  };
  for (const c of p.cases) {
    const got = scoreFeatures(b, c.features);
    const e = c.expected;
    close(got.p_automated, e.p_automated, "p_automated");
    close(got.p_non_browser, e.p_non_browser, "p_non_browser");
    close(got.agent_p, e.agent_p, "agent_p");
    close(got.location_p, e.location_p, "location_p");
    if (got.agent !== e.agent || got.location !== e.location) throw new Error(`parity: labels ${got.agent}/${got.location} != ${e.agent}/${e.location}`);
    if ((e.reasons ?? []).map((r) => r.feature).join() !== (got.reasons ?? []).map((r) => r.feature).join()) throw new Error("parity: reasons differ");
  }
  return p.cases.length;
}

/** Bundles found in a models folder (each sub-folder with a model.json), newest first. */
export function listBundles(modelsDir: string): Array<{ version: string; status: string; feature_version: string; created_at: string | null; heads: string[] }> {
  if (!existsSync(modelsDir)) return [];
  const out = [];
  for (const name of readdirSync(modelsDir)) {
    if (!VERSION_RE.test(name)) continue;
    try {
      const m = JSON.parse(readFileSync(path.join(modelsDir, name, "model.json"), "utf8")) as BundleMeta;
      out.push({ version: m.version, status: m.status, feature_version: m.feature_version, created_at: m.created_at ?? null, heads: Object.keys(m.heads) });
    } catch { /* half-copied or unreadable: not offered */ }
  }
  return out.sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
}

export interface TrainingRequirement { what: string; have: number; need: number; ok: boolean }
export interface TrainingSummary {
  snapshot: string | null;
  /** Labelled visits the model learned from and was validated on (out of fold), and their make-up. */
  visits: number | null; runs: number | null; groups: number | null; human_visits: number; automated_visits: number;
  validation: { method: string; folds: number | null; roc_auc: number | null; live_roc_auc: number | null };
  /** Minimum data for the score to be trusted, and what's there now. */
  requirements: TrainingRequirement[];
  /** Other gates that failed (e.g. human false-positive rate not measurable yet). */
  other_gaps: string[];
  /** All gates passed: enough data for the score to be accurate. */
  enough: boolean;
}

/** What the bundle says about the data behind it (uhoney-ml model.json trained_on), for the dashboard. */
export function trainingSummary(meta: BundleMeta): TrainingSummary {
  const t = (meta.trained_on ?? {}) as any;
  const labels = t.labels ?? {};
  const byTier: Array<{ y_kind: string; visits: number }> = labels.by_tier ?? [];
  const human = byTier.filter((r) => r.y_kind === "human").reduce((n, r) => n + Number(r.visits || 0), 0);
  const automated = byTier.filter((r) => r.y_kind !== "human").reduce((n, r) => n + Number(r.visits || 0), 0);
  const failed: string[] = t.gates?.failed ?? [];
  // Newer bundles carry structured requirements; older ones only "what: have/need" lines in gates.failed.
  let requirements: TrainingRequirement[] = Array.isArray(t.sufficiency)
    ? t.sufficiency.filter((r: any) => String(r.what).startsWith("L1")).map((r: any) => ({ what: String(r.what), have: Number(r.have), need: Number(r.need), ok: Boolean(r.ok) }))
    : [];
  if (!requirements.length) {
    requirements = failed.map((f) => /^(.+): (\d+)\/(\d+)$/.exec(f)).filter(Boolean).map((m) => ({ what: m![1]!, have: Number(m![2]), need: Number(m![3]), ok: false }));
  }
  const v = t.validation ?? {};
  return {
    snapshot: t.snapshot ?? null,
    visits: labels.usable_visits ?? v.visits ?? null, runs: labels.runs ?? v.runs ?? null, groups: labels.groups ?? v.groups ?? null,
    human_visits: v.human_visits ?? human, automated_visits: v.automated_visits ?? automated,
    validation: { method: v.method ?? "out-of-fold, grouped by run", folds: v.folds ?? null, roc_auc: v.roc_auc ?? null, live_roc_auc: v.live_roc_auc ?? null },
    requirements,
    other_gaps: failed.filter((f) => !/^(.+): (\d+)\/(\d+)$/.test(f)),
    enough: Boolean(t.gates?.passed),
  };
}
