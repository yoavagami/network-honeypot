import { useEffect, useState } from "react";
import { mlApi, type MlStatus, type MlVisit, type VisitRow } from "../merchantApi.js";
import { useAuth } from "../hooks/useAuth.js";
import { ProbabilityBar } from "./AgentBadge.js";

/**
 * Shadow ML model in the admin dashboard (docs/ML.md). Everything here renders nothing unless
 * the server has ML_ENABLED and the model is scoring, so with ML off the dashboard looks exactly as before.
 */

let cached: Promise<MlStatus | null> | null = null;
/** ML status, fetched once per page load (null when the server doesn't answer or ML isn't configured). */
export function useMlStatus(): [MlStatus | null, (s: MlStatus) => void] {
  const [s, setS] = useState<MlStatus | null>(null);
  useEffect(() => {
    cached ??= mlApi.status().catch(() => null);
    void cached.then(setS);
  }, []);
  const update = (n: MlStatus) => { cached = Promise.resolve(n); setS(n); };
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

export function ShowMlToggle({ checked, onChange, status }: { checked: boolean; onChange: (v: boolean) => void; status: MlStatus | null }) {
  if (!mlScoring(status)) return null;
  return (
    <label className="small" title={`Shadow model ${status!.active_version}: shown for comparison, it decides nothing`}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> Show ML score
    </label>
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
export function MlVisitPanel({ m, rulesP, atPay }: { m: MlVisit | null | undefined; rulesP: number; atPay?: Array<{ order_id: string; model_at_pay?: { p_automated?: number; version: string } | null }> }) {
  if (!m) return <div className="panel"><h2>ML model (shadow)</h2><p className="muted">Not scored yet: the model scores visits within about 10 seconds.</p></div>;
  const automated = (m.score ?? 0) >= 0.5;
  return (
    <div className="panel">
      <h2>ML model (shadow)</h2>
      <p className="muted small" style={{ marginTop: 0 }}>Model {m.version}{m.scoredAt ? ` · scored ${new Date(m.scoredAt).toLocaleString()}` : ""}. For comparison only: decisions use the rules.</p>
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
