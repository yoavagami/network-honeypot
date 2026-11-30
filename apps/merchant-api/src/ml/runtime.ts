import path from "node:path";
import { FEATURE_VERSION } from "@honeypot/detection";
import type { MerchantSql } from "@honeypot/merchant-db";
import type { ModelOpinion } from "@honeypot/merchant-contract";
import { listBundles, loadBundle, scoreFeatures, trainingSummary, VERSION_RE, type Bundle, type ModelScore, type TrainingSummary } from "./bundle.js";

/**
 * The ML model in shadow (docs/ML.md). Three levels of switch:
 *   ML_ENABLED (env, default off)   master switch. Off: nothing here runs, nothing is stored, the dashboard
 *                                   hides every ML control. The emergency stop.
 *   ml_settings.scoring (admin UI)  score visits and Pay with the model and store the result.
 *   ml_settings.api (admin UI)      also return the score in /v1/assess and webhooks (only while scoring is on).
 * The model never decides anything: decisions read the rules' verdict only.
 * A bundle that's missing or fails its parity check is not loaded; ML then scores nothing until it's fixed.
 */

export interface MlSettings { scoring: boolean; api: boolean; version: string | null; updated_at: string | null; updated_by: string | null }

export interface MlStatus {
  enabled: boolean;              // ML_ENABLED
  settings: MlSettings;
  active_version: string | null; // loaded and scoring
  load_error: string | null;
  feature_version: string;
  models_dir: string;
  /** The loaded model's training data: size, validation, minimum needed, and whether it's enough. */
  training: TrainingSummary | null;
}

const OFF: MlSettings = { scoring: false, api: false, version: null, updated_at: null, updated_by: null };

export class MlRuntime {
  private settings: MlSettings = OFF;
  private bundle: Bundle | null = null;
  private loadError: string | null = null;
  private loggedError: string | null = null;

  constructor(readonly enabled: boolean, readonly modelsDir: string, private log: (o: object) => void = () => {}) {}

  /** The loaded bundle when scoring is on; null otherwise. */
  get active(): Bundle | null {
    return this.enabled && this.settings.scoring ? this.bundle : null;
  }
  /** Return the score in the API? Only while scoring is on with a loaded bundle. */
  get apiOn(): boolean {
    return Boolean(this.active && this.settings.api);
  }

  score(features: Record<string, unknown> | null | undefined): ModelScore | null {
    const b = this.active;
    if (!b) return null;
    try {
      return scoreFeatures(b, features);
    } catch (err) {
      this.logOnce(`scoring failed: ${String((err as Error)?.message ?? err)}`);
      return null;
    }
  }

  status(): MlStatus {
    return { enabled: this.enabled, settings: this.settings, active_version: this.active?.meta.version ?? null, load_error: this.loadError,
             feature_version: FEATURE_VERSION, models_dir: this.modelsDir, training: this.bundle ? trainingSummary(this.bundle.meta) : null };
  }

  versions() {
    return this.enabled ? listBundles(this.modelsDir) : [];
  }

  /** Check a version loads and passes parity, without switching to it. */
  tryLoad(version: string): string | null {
    if (!VERSION_RE.test(version)) return "not a model version";
    try {
      loadBundle(path.join(this.modelsDir, version), FEATURE_VERSION);
      return null;
    } catch (err) {
      return String((err as Error)?.message ?? err);
    }
  }

  /** Read the admin switches and (re)load the chosen bundle if it changed. Never throws. */
  async refresh(sql: MerchantSql): Promise<void> {
    if (!this.enabled) return;
    try {
      const [row] = await sql<MlSettings[]>`SELECT scoring, api, version, updated_at, updated_by FROM ml_settings WHERE id`;
      this.settings = row ? { ...row, updated_at: row.updated_at ? new Date(row.updated_at).toISOString() : null } : OFF;
    } catch (err) {
      this.logOnce(`reading ml_settings failed: ${String((err as Error)?.message ?? err)}`);
      return;
    }
    const want = this.settings.version;
    if (!want) { this.bundle = null; this.loadError = null; return; }
    if (this.bundle?.meta.version === want) return;
    try {
      this.bundle = loadBundle(path.join(this.modelsDir, want), FEATURE_VERSION);
      this.loadError = null;
      this.loggedError = null;
      this.log({ msg: "ml model loaded", version: want, heads: Object.keys(this.bundle.meta.heads) });
    } catch (err) {
      this.bundle = null;
      this.loadError = String((err as Error)?.message ?? err);
      this.logOnce(`ml model ${want} not loaded: ${this.loadError}`);
    }
  }

  private logOnce(msg: string) {
    if (this.loggedError === msg) return;
    this.loggedError = msg;
    this.log({ msg });
  }
}

/** The process-wide runtime. Off (and inert) until index.ts configures it from the environment. */
let runtime = new MlRuntime(false, "/models");
export const ml = () => runtime;
export function configureMl(r: MlRuntime) { runtime = r; }

/** The `model` object in API responses and webhooks (only when the API switch is on). */
export function apiModel(s: ModelScore | null | undefined): ModelOpinion | undefined {
  if (!s || s.p_automated === undefined) return undefined;
  const automated = s.p_automated >= 0.5;
  return {
    version: s.version,
    status: "shadow",
    score: s.p_automated,
    agent: automated && s.agent && s.agent !== "unknown" ? s.agent : null,
    location: automated ? s.location ?? null : null,
    reasons: (s.reasons ?? []).slice(0, 3).map((r) => ({ feature: r.feature, direction: r.contribution > 0 ? ("automated" as const) : ("human" as const) })),
  };
}
