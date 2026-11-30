import { useState } from "react";
import type { TestRunDetail, VisitRow } from "../merchantApi.js";
import { VisitsTable, fmtMoney, fmtTime } from "./MerchantViews.js";
import { ResultCell, agentName, runName } from "./TestRunsPanel.js";
import { ShowMlToggle, useShowMl } from "./MlControls.js";

/**
 * One merchant test run: what was asked, what happened (the runner's report), and how uHoney scored
 * its visits. `full`: admin view, which adds the prompt, transcript and run log.
 */
export function TestRunDetailView({ d, visitBase, full }: { d: TestRunDetail; visitBase: string; full?: boolean }) {
  const { run, result } = d;
  const [copied, setCopied] = useState(false);
  const test = d.visits.filter((v) => !v.livemode);
  const live = d.visits.filter((v) => v.livemode);
  const [showMlPref, setShowMl, mlStatus] = useShowMl();
  const showMl = Boolean(full) && showMlPref;
  // Did the shadow model get this run right? (agent run: any visit ≥ 0.5; manual run: every visit < 0.5)
  const scored = d.visits.filter((v) => v.model_score != null);
  const mlRight = !scored.length ? null : run.kind === "human" ? scored.every((v) => v.model_score! < 0.5) : scored.some((v) => v.model_score! >= 0.5);
  return (
    <>
      <div className="grid-2">
        <div className="panel">
          <h2>What was asked</h2>
          <dl className="kv">
            {full && <><dt>Site</dt><dd>{run.company} <span className="muted small mono">{run.merchant_id}</span></dd></>}
            <dt>Run</dt><dd className="mono">{runName(run.label)}</dd>
            <dt>Type</dt><dd>{run.kind === "human" ? "Manual run (a person)" : <>{agentName(run.agent)}{run.agent_mode ? <span className="muted"> · {run.agent_mode}</span> : null}</>}</dd>
            {run.scenario && <><dt>Scenario</dt><dd>{run.scenario}</dd></>}
            <dt>Start page</dt><dd className="mono small">{run.start_url}</dd>
            <dt>Created</dt><dd>{fmtTime(run.created_at)} <span className="muted">· {run.created_by_kind === "uhoney" ? `by uHoney${full ? ` (${run.created_by})` : ""}` : run.created_by.replace(/^user:/, "")}</span></dd>
            <dt>Status</dt><dd><span className={`check-pill ${run.status === "open" ? "match" : "unknown"}`}>{run.status}</span> <span className="muted small">{run.status === "open" ? `until ${fmtTime(run.expires_at)}` : ""}</span></dd>
            {run.notes && <><dt>Notes</dt><dd>{run.notes}</dd></>}
          </dl>
          {run.link && (
            <p className="small" style={{ marginTop: ".75rem" }}>
              <button type="button" className="small" onClick={() => { void navigator.clipboard?.writeText(run.link!); setCopied(true); }}>{copied ? "Copied" : "Copy run link"}</button>
            </p>
          )}
        </div>
        <div className="panel">
          <h2>What happened</h2>
          {!result ? <p className="muted">Nothing reported for this run. Runs started by uHoney's test runner report their outcome and the order check here.</p> : (
            <dl className="kv">
              <dt>Outcome</dt><dd><ResultCell r={{ result_outcome: result.outcome, result_verdict: result.verdict, result_interventions: result.interventions, result_reported_at: result.reported_at }} /></dd>
              {result.agent_location && <><dt>Agent ran</dt><dd>{result.agent_location}{result.browser ? <span className="muted"> · {result.browser}</span> : null}</dd></>}
              {result.flow && <><dt>Flow</dt><dd>{result.flow}</dd></>}
              {result.order_id && <><dt>Order</dt><dd className="mono">{result.order_id}{result.amount_cents != null ? <span className="muted"> · {fmtMoney(result.amount_cents, "EUR")}</span> : null}</dd></>}
              {full && result.payment_ref && <><dt>Payment ref</dt><dd className="mono small">{result.payment_ref}</dd></>}
              <dt>Reported</dt><dd>{fmtTime(result.reported_at)}{full && result.reported_by ? <span className="muted"> · {result.reported_by}</span> : null}</dd>
            </dl>
          )}
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat-card"><div className="label">Visits</div><div className="value">{run.visits}</div></div>
        <div className="stat-card"><div className="label">Detected as</div><div className="value" style={{ fontSize: "1rem" }}>{run.detected_agents.length ? run.detected_agents.join(", ") : run.kind === "human" ? "no agent" : "not named"}</div></div>
        <div className="stat-card"><div className="label">Highest P(AI agent)</div><div className="value">{run.max_probability != null ? `${Math.round(run.max_probability * 100)}%` : "—"}</div></div>
        <div className="stat-card"><div className="label">Orders</div><div className="value">{run.orders}</div></div>
        <div className="stat-card"><div className="label" title="Of all events in this run's sessions, the share that carried the run label">Labelled</div><div className="value">{run.coverage != null ? `${Math.round(run.coverage * 100)}%` : "—"}</div></div>
      </div>

      <div className="toolbar"><h2 style={{ marginRight: "auto" }}>How uHoney scored it</h2>{full && <ShowMlToggle checked={showMlPref} onChange={setShowMl} status={mlStatus} />}</div>
      {showMl && mlRight !== null && (
        <div className={`banner ${mlRight ? "" : "warn"}`} style={{ marginBottom: "1rem" }}>
          ML model (shadow): {mlRight ? "right" : "wrong"} on this {run.kind === "human" ? "manual" : "agent"} run ({scored.length} of {d.visits.length} visits scored).
        </div>
      )}
      <VisitsPanel title={live.length ? "Test-key visits" : undefined} visits={test} base={visitBase} mode="test" hideIfEmpty={live.length > 0} showModel={showMl} />
      {live.length > 0 && <VisitsPanel title="Live-key visits" visits={live} base={visitBase} mode="live" showModel={showMl} />}

      {full && result && (result.prompt || result.transcript || result.run_log) && (
        <div className="panel">
          <h2>Runner record <span className="muted small">(uHoney only)</span></h2>
          {result.prompt && <details open><summary>Prompt</summary><pre className="pre-wrap">{result.prompt}</pre></details>}
          {result.transcript && <details><summary>Transcript</summary><pre className="pre-wrap">{result.transcript}</pre></details>}
          {result.run_log && <details><summary>Run log</summary><pre className="pre-wrap">{result.run_log}</pre></details>}
          {result.details && Object.keys(result.details).length > 0 && <details><summary>Details</summary><pre className="pre-wrap">{JSON.stringify(result.details, null, 2)}</pre></details>}
        </div>
      )}
    </>
  );
}

function VisitsPanel({ title, visits, base, mode, hideIfEmpty, showModel }: { title?: string; visits: VisitRow[]; base: string; mode: "test" | "live"; hideIfEmpty?: boolean; showModel?: boolean }) {
  if (hideIfEmpty && !visits.length) return null;
  return (
    <div className="panel">
      {title && <h3 style={{ marginTop: 0 }}>{title}</h3>}
      {visits.length ? <VisitsTable visits={visits} base={base} mode={mode} showModel={showModel} /> : <p className="muted">No visits yet. Open the run link to start.</p>}
    </div>
  );
}
