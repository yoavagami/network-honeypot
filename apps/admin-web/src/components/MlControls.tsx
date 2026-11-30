import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { mlApi, type MlStatus, type MlTraining, type MlVisit, type OrderDetail, type OrderRow, type VisitRow } from "../merchantApi.js";
import { useAuth } from "../hooks/useAuth.js";
import { ProbabilityBar } from "./AgentBadge.js";

/**
 * Shadow ML model in the admin dashboard (docs/ML.md). Everything here renders nothing unless
 * the server has ML_ENABLED and the model is scoring, so with ML off the dashboard looks exactly as before.
 */

let last: MlStatus | null = null;
/** ML status: the last known value at once, then re-read from the server on every page (switches change). */
export function useMlStatus(): [MlStatus | null, (s: MlStatus) => void] {
  const [s, setS] = useState<MlStatus | null>(last);
  useEffect(() => {
    let alive = true;
    mlApi.status().then((n) => { last = n; if (alive) setS(n); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const update = (n: MlStatus) => { last = n; setS(n); };
  return [s, update];
}

/** The model is scoring right now: the "Show ML score" tick-box is offered. */
export const mlScoring = (s: MlStatus | null) => Boolean(s?.enabled && s.settings.scoring && s.active_version);

const KEY = "uh_show_ml";
/** This browser's "show ML data" choice, whatever the model's state (the settings page edits it). */
export function useShowMlPreference(): [boolean, (v: boolean) => void] {
  const [on, setOn] = useState<boolean>(() => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } });
  const set = (v: boolean) => { setOn(v); try { localStorage.setItem(KEY, v ? "1" : "0"); } catch { /* not remembered */ } };
  return [on, set];
}
/** The "Show ML score" tick-box, remembered per browser. Always false while the model isn't scoring. */
export function useShowMl(): [boolean, (v: boolean) => void, MlStatus | null] {
  const [status] = useMlStatus();
  const [on, set] = useShowMlPreference();
  return [on && mlScoring(status), set, status];
}

/** Shown whenever ML is enabled on the server; disabled (with the reason) while the model isn't scoring. */
export function ShowMlToggle({ checked, onChange, status }: { checked: boolean; onChange: (v: boolean) => void; status: MlStatus | null }) {
  if (!status?.enabled) return null;
  const on = mlScoring(status);
  return (
    <label className="small" title={on ? `Shadow model ${status.active_version}: shown for comparison, it decides nothing` : "The ML model is off: turn it on in Agent detection → ML model settings"}>
      <input type="checkbox" disabled={!on} checked={on && checked} onChange={(e) => onChange(e.target.checked)} /> Show ML data
    </label>
  );
}

/** Order page: the model's verdict as of Pay, next to the rules' (the order's decision came from the rules). */
export function MlOrderPanel({ m, rulesP }: { m: OrderDetail["model_at_pay"]; rulesP: number }) {
  if (!m || m.p_automated == null) return <div className="panel"><h2>ML model at Pay (shadow)</h2><p className="muted">Not scored yet: orders are scored within about 10 seconds of their features at Pay being stored.</p></div>;
  return (
    <MlVisitPanel
      title="ML model at Pay (shadow)"
      m={{ version: m.version, score: m.p_automated, pNonBrowser: m.p_non_browser ?? null, agent: m.agent ?? null, location: m.location ?? null, reasons: m.reasons ?? [], scoredAt: null }}
      rulesP={rulesP}
      note="As of the Pay request: what the model could know when the order was assessed. The decision came from the rules."
    />
  );
}

export const MODEL_FILTER_OPTIONS: Array<[string, string]> = [
  ["", "Any ML score"], ["disagree", "ML disagrees with rules"], ["automated", "ML: automated (≥ 0.5)"], ["human", "ML: human (< 0.5)"], ["scored", "Scored by ML"],
];
export const MODEL_AGENT_OPTIONS: Array<[string, string]> = [
  ["", "Any ML agent"], ["claude_in_chrome", "Claude in Chrome"], ["comet", "Comet"], ["chatgpt_agent", "ChatGPT agent"], ["operator", "Operator"], ["gemini", "Gemini"], ["unknown", "Unknown agent"],
];

/** The rules and the model on different sides of 0.5. */
export const disagrees = (v: VisitRow) => v.model_score != null && (v.model_score >= 0.5) !== (v.probability >= 0.5);

/** Orders table: the model's score as of Pay vs the order's (rules') score. */
export function OrderModelCells({ o }: { o: OrderRow }) {
  if (o.model_score == null) return <><td className="muted">not scored</td><td /></>;
  const differs = (o.model_score >= 0.5) !== (o.score >= 0.5);
  return (
    <>
      <td title={`Model ${o.model_version}, as of Pay`}>
        <ProbabilityBar p={o.model_score} />
        {differs && <span className="badge medium" style={{ marginLeft: ".3rem" }} title="The ML model and the rules disagree">⚠ differs</span>}
      </td>
      <td className="small">{o.model_score >= 0.5 ? <>{o.model_agent ?? "—"}{o.model_location ? <span className="muted"> · {o.model_location}</span> : null}</> : <span className="muted">—</span>}</td>
    </>
  );
}

export function ModelCells({ v }: { v: VisitRow }) {
  if (v.model_score == null) return <><td className="muted">not scored yet</td><td /></>;
  const automated = v.model_score >= 0.5;
  return (
    <>
      <td title={`Model ${v.model_version}`}>
        <ProbabilityBar p={v.model_score} />
        {disagrees(v) && <span className="badge medium" style={{ marginLeft: ".3rem" }} title="The ML model and the rules disagree">⚠ differs</span>}
      </td>
      <td className="small">{automated ? <>{v.model_agent ?? "—"}{v.model_location ? <span className="muted"> · {v.model_location}</span> : null}</> : <span className="muted">—</span>}</td>
    </>
  );
}

const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}%`);

/** Visit page: the model's verdict and its reasons, next to the rules'. */
export function MlVisitPanel({ m, rulesP, atPay, title = "ML model (shadow)", note }: { m: MlVisit | null | undefined; rulesP: number; atPay?: Array<{ order_id: string; model_at_pay?: { p_automated?: number; version: string } | null }>; title?: string; note?: string }) {
  if (!m) return <div className="panel"><h2>{title}</h2><p className="muted">Not scored yet: the model scores visits within about 10 seconds.</p></div>;
  const automated = (m.score ?? 0) >= 0.5;
  return (
    <div className="panel">
      <h2>{title}</h2>
      <p className="muted small" style={{ marginTop: 0 }}>Model {m.version}{m.scoredAt ? ` · scored ${new Date(m.scoredAt).toLocaleString()}` : ""}. {note ?? "For comparison only: decisions use the rules."}</p>
      <div className="verdict-hero">
        <div><div className="muted small">P(automated), model</div><ProbabilityBar p={m.score ?? 0} /></div>
        <div><div className="muted small">P(AI agent), rules</div><ProbabilityBar p={rulesP} /></div>
        <div><div className="muted small">Without a browser</div><div>{automated ? pct(m.pNonBrowser) : "—"}</div></div>
        <div><div className="muted small">Which agent</div><div className="mono">{automated ? m.agent ?? "—" : "—"}</div></div>
        <div><div className="muted small">Browser</div><div>{automated ? m.location ?? "—" : "—"}</div></div>
      </div>
      {(m.score != null) && (m.score >= 0.5) !== (rulesP >= 0.5) && <div className="banner warn">The model and the rules disagree on this visit.</div>}
      <h3>Why (top features)</h3>
      {m.reasons.length === 0 ? <p className="muted">No single feature stood out.</p> : (
        <table>
          <thead><tr><th>Feature</th><th>Value</th><th>Pushed toward</th><th>Strength</th></tr></thead>
          <tbody>
            {m.reasons.map((r) => (
              <tr key={r.feature}>
                <td className="mono">{r.feature}</td>
                <td>{r.value == null ? <span className="muted">not measured</span> : String(Math.round(r.value * 1000) / 1000)}</td>
                <td>{r.contribution > 0 ? <span className="badge medium">automated</span> : <span className="badge low">human</span>}</td>
                <td>{Math.abs(r.contribution).toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {atPay && atPay.some((a) => a.model_at_pay?.p_automated != null) && (
        <p className="small">At Pay (what the model could know when the order was assessed): {atPay.filter((a) => a.model_at_pay?.p_automated != null).map((a) => `order ${a.order_id}: ${pct(a.model_at_pay!.p_automated)}`).join(" · ")}</p>
      )}
    </div>
  );
}

/** Agent detection → ML model settings: the model's status and the switches (superadmins change them). */
export function MlSettingsCard() {
  const { role } = useAuth();
  const [status, setStatus] = useMlStatus();
  const [draft, setDraft] = useState<{ scoring: boolean; api: boolean; version: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (status) setDraft({ scoring: status.settings.scoring, api: status.settings.api, version: status.settings.version ?? status.versions[0]?.version ?? null }); }, [status]);
  if (!status) return null;
  const canEdit = role === "superadmin" && status.enabled;
  const save = async () => {
    if (!draft) return;
    setBusy(true); setError(null);
    try { setStatus(await mlApi.save(draft)); } catch (e) { setError(String((e as Error).message ?? e)); } finally { setBusy(false); }
  };
  const dirty = draft && (draft.scoring !== status.settings.scoring || draft.api !== status.settings.api || draft.version !== status.settings.version);
  return (
    <div className="panel">
      <h2>Model switches</h2>
      {!status.enabled ? (
        <p className="muted">ML is off on this server (<code>ML_ENABLED</code> isn't set). Nothing is scored or stored, and no ML controls are shown. Set <code>ML_ENABLED=true</code> in the server's <code>.env</code> and restart merchant-api to allow it.</p>
      ) : (
        <>
          <p className="small muted" style={{ marginTop: 0 }}>
            The model scores every visit and every Pay request for comparison. It never changes a decision.
            {" "}Status: {status.active_version ? <strong>scoring with {status.active_version}</strong> : status.settings.scoring ? <strong>on, but no model loaded</strong> : "off"}
            {status.settings.updated_by ? ` · last changed by ${status.settings.updated_by} ${status.settings.updated_at ? new Date(status.settings.updated_at).toLocaleString() : ""}` : ""}
          </p>
          {status.load_error && <div className="banner warn">Model not loaded: {status.load_error}</div>}
          {error && <div className="banner warn">{error}</div>}
          {draft && (
            <div className="toolbar" style={{ flexWrap: "wrap", gap: "1rem" }}>
              <label className="small"><input type="checkbox" disabled={!canEdit} checked={draft.scoring} onChange={(e) => setDraft({ ...draft, scoring: e.target.checked, api: e.target.checked && draft.api })} /> ML model on (score every visit and Pay)</label>
              <label className="small" title="Adds a `model` object to /v1/assess responses and webhooks"><input type="checkbox" disabled={!canEdit || !draft.scoring} checked={draft.api} onChange={(e) => setDraft({ ...draft, api: e.target.checked })} /> Include the ML score and data in the API</label>
              <select disabled={!canEdit} value={draft.version ?? ""} onChange={(e) => setDraft({ ...draft, version: e.target.value || null })} aria-label="Model version">
                <option value="">No model</option>
                {status.versions.map((v) => <option key={v.version} value={v.version} disabled={v.feature_version !== status.feature_version}>{v.version} · {v.status}{v.feature_version !== status.feature_version ? ` (features ${v.feature_version}, needs ${status.feature_version})` : ""}</option>)}
              </select>
              {canEdit && <button type="button" onClick={save} disabled={busy || !dirty}>{busy ? "Saving…" : "Save"}</button>}
            </div>
          )}
          {!status.versions.length && <p className="small muted">No models on the server yet (<code>{status.models_dir}</code>). Publish one with <code>uhoney-ml publish</code>.</p>}
          {role !== "superadmin" && <div className="banner" style={{ marginTop: ".75rem" }}>Read only: only a superadmin can change these switches.</div>}
        </>
      )}
    </div>
  );
}

const REQ_LABEL: Record<string, string> = {
  "L1 human runs": "Human test runs", "L1 human visits": "Human visits", "L1 agent runs": "Agent test runs",
};
const reqLabel = (w: string) => REQ_LABEL[w] ?? w;

/** ML model settings: what the loaded model was trained and validated on, against the minimum for an accurate model. */
export function MlTrainingPanel({ t, version }: { t: MlTraining | null; version: string | null }) {
  if (!t) return null;
  const short = t.requirements.filter((r) => !r.ok);
  return (
    <div className="panel">
      <h2>Training &amp; validation data {version ? <span className="muted small mono">({version})</span> : null}</h2>
      <div className={`banner ${t.enough ? "" : "warn"}`} style={{ marginBottom: ".75rem" }}>
        {t.enough
          ? "Enough data: the model passed all its accuracy gates."
          : <>Not enough data yet: <strong>the ML score isn't accurate</strong> and is shown for comparison only. {short.length ? `Missing: ${short.map((r) => `${r.need - r.have} more ${reqLabel(r.what).toLowerCase()}`).join(", ")}.` : ""}</>}
      </div>
      <dl className="kv">
        <dt>Trained and validated on</dt>
        <dd>{t.visits ?? "—"} labelled visits ({t.automated_visits} automated, {t.human_visits} human) from {t.runs ?? "—"} runs{t.snapshot ? `, snapshot ${t.snapshot}` : ""}</dd>
        <dt>Validation set</dt>
        <dd>
          Every labelled visit, scored out of fold{t.validation.folds ? ` in ${t.validation.folds} folds` : ""}: a model that never saw its run or browser session scores it
          {t.groups ? ` (${t.groups} independent groups)` : ""}. While data is this small there is no separate hold-out set.
        </dd>
        {t.validation.roc_auc != null && <><dt>Result on that set</dt><dd>ROC-AUC {t.validation.roc_auc.toFixed(2)}{t.validation.live_roc_auc != null ? ` (rules on the same visits: ${t.validation.live_roc_auc.toFixed(2)})` : ""}. Indicative only until the minimums below are met.</dd></>}
      </dl>
      <h3>Minimum for an accurate model</h3>
      <table>
        <thead><tr><th>Needed</th><th>Have</th><th>Minimum</th><th></th></tr></thead>
        <tbody>
          {t.requirements.map((r) => (
            <tr key={r.what}><td>{reqLabel(r.what)}</td><td>{r.have}</td><td>{r.need}</td><td>{r.ok ? <span className="badge low">enough</span> : <span className="badge medium">not enough</span>}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="small muted">
        Why these numbers: about 300 human visits with no false alarm are needed to say "flags at most 1% of real shoppers" with 95% confidence,
        and about 150 runs of each kind so the score doesn't learn one task, site or browser.
      </p>
      {t.other_gaps.length > 0 && <ul className="small muted">{t.other_gaps.map((g) => <li key={g}>{g}</li>)}</ul>}
    </div>
  );
}

/** Under "Show ML data": says plainly when the model's training data is too small for its score to be accurate. */
export function MlAccuracyNote({ status }: { status: MlStatus | null }) {
  const t = status?.training;
  if (!mlScoring(status) || !t || t.enough) return null;
  const humans = t.requirements.find((r) => r.what === "L1 human visits");
  const agents = t.requirements.find((r) => r.what === "L1 agent runs");
  return (
    <p className="small" style={{ margin: "-.25rem 0 .75rem", color: "var(--warn, #b26b00)" }}>
      ⚠ ML data isn't accurate yet: the model was trained on only {t.visits ?? "?"} labelled visits ({t.human_visits} human).
      {humans || agents ? ` It needs at least ${[humans && `${humans.need} human visits`, agents && `${agents.need} agent runs`].filter(Boolean).join(" and ")}.` : ""}
      {" "}Use the ML columns for comparison only. <Link to="/settings/ml">Details →</Link>
    </p>
  );
}
