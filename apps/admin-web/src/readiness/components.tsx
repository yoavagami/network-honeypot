import { useState } from "react";
import type { EvidenceRow, Finding, Journey, RunDetail, RunRow, Score, Severity } from "./api.js";

/** Shared readiness views: the admin and merchant pages show the same report, from different APIs. */

export const LEVEL_NAMES: Record<number, string> = {
  0: "L0 · Blocked", 1: "L1 · Loads", 2: "L2 · Searchable", 3: "L3 · Product reached", 4: "L4 · Checkout reached", 5: "L5 · Purchase completed",
};
const PROTOCOL_NAMES: Record<string, string> = { none: "None", declared: "Declared", validated: "Validated", verified: "Verified" };
const OUTCOME_NAMES: Record<string, string> = {
  completed_purchase: "Completed a purchase", reached_checkout: "Reached checkout", reached_checkout_login: "Reached checkout (sign-in first)",
  reached_cart: "Reached the cart", blocked_at_checkout: "Blocked at checkout", blocked_at_add_to_cart: "Blocked at add to cart",
  reached_product: "Reached a product", blocked_at_search: "Blocked at search", blocked_at_entry: "Blocked at the door", not_run: "Not run", error: "Error",
};
const SEVERITY_BADGE: Record<Severity, string> = { critical: "critical", major: "high", minor: "medium", info: "info" };
const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, major: 1, minor: 2, info: 3 };
const RESULT_ORDER: Record<string, number> = { fail: 0, partial: 1, not_tested: 2, pass: 3, not_applicable: 4 };

export const fmtDate = (s: string | null | undefined) => (s ? new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "–");
export const scoreColor = (n: number | null | undefined) =>
  n == null ? "var(--text-muted)" : n >= 75 ? "var(--low)" : n >= 50 ? "var(--medium)" : n >= 30 ? "var(--high)" : "var(--critical)";

export function ScoreNumber({ value, size = "1.6rem" }: { value: number | null | undefined; size?: string }) {
  return <span style={{ fontSize: size, fontWeight: 700, color: scoreColor(value) }}>{value ?? "–"}</span>;
}

export function LevelBadge({ level }: { level: number | null | undefined }) {
  if (level == null) return <span className="muted">–</span>;
  const cls = level >= 4 ? "low" : level >= 3 ? "medium" : level >= 1 ? "high" : "critical";
  return <span className={`badge ${cls}`} title={LEVEL_NAMES[level]}>L{level}</span>;
}

export function RunStatus({ r }: { r: Pick<RunRow, "status" | "beta" | "error"> }) {
  return (
    <>
      {r.status !== "completed" && <span className={`badge ${r.status === "failed" ? "critical" : "info"}`} title={r.error ?? undefined}>{r.status}</span>}
      {r.beta && <span className="badge info" title="Captured before ingestion existed (2026-12-23 field tests); rescored by the server">beta</span>}
    </>
  );
}

/** Header cards: overall, web door, protocol door, confidence. */
export function ScoreSummary({ score }: { score: Score }) {
  return (
    <>
      <div className="stat-grid">
        <div className="stat-card"><div className="label">Agent readiness</div><div className="value"><ScoreNumber value={score.overall} /><span className="muted small"> / 100</span></div></div>
        <div className="stat-card"><div className="label">Web door (browser agents)</div><div className="value" style={{ fontSize: "1.1rem" }}>{score.web_level == null ? "–" : LEVEL_NAMES[score.web_level]}</div></div>
        <div className="stat-card"><div className="label">Protocol door (UCP / ACP)</div><div className="value" style={{ fontSize: "1.1rem" }}>{PROTOCOL_NAMES[score.protocol_level] ?? score.protocol_level}</div></div>
        <div className="stat-card"><div className="label">Confidence</div><div className="value" style={{ fontSize: "1.1rem" }}>{score.confidence} <span className="muted small">· {Math.round(score.coverage * 100)}% coverage</span></div></div>
      </div>
      {score.caps.length > 0 && (
        <div className="banner warn">
          <strong>Score capped.</strong> {score.caps.join(" · ")}
        </div>
      )}
    </>
  );
}

export function CategoryTable({ score }: { score: Score }) {
  return (
    <div className="panel">
      <h2>Categories</h2>
      <table>
        <thead><tr><th>Category</th><th>Score</th><th>Weight</th><th>Findings</th><th>Failed</th></tr></thead>
        <tbody>
          {score.categories.filter((c) => c.weight > 0 || c.findings > 0).map((c) => (
            <tr key={c.id}>
              <td>{c.id} · {c.name}</td>
              <td>
                {c.score == null ? <span className="muted">not tested</span> : (
                  <div style={{ display: "flex", alignItems: "center", gap: ".5rem" }}>
                    <div style={{ width: 90, height: 6, background: "var(--border)", borderRadius: 3 }}>
                      <div style={{ width: `${c.score}%`, height: 6, borderRadius: 3, background: scoreColor(c.score) }} />
                    </div>
                    <ScoreNumber value={c.score} size=".95rem" />
                  </div>
                )}
              </td>
              <td className="muted">{c.weight}%</td>
              <td>{c.findings}</td>
              <td>{c.failed ? <span style={{ color: "var(--high)" }}>{c.failed}{c.critical ? ` (${c.critical} critical)` : ""}</span> : 0}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">Rubric {score.rubric_version} ({score.family}). The server computes every score from the findings; a runner's own numbers are ignored.</p>
    </div>
  );
}

function EvidenceThumbs({ keys, evidence, url }: { keys: string[]; evidence: EvidenceRow[]; url: (id: string) => string }) {
  const rows = keys.map((k) => evidence.find((e) => e.key === k)).filter((e): e is EvidenceRow => Boolean(e));
  if (!rows.length) return null;
  return (
    <div className="pill-row" style={{ marginTop: ".4rem" }}>
      {rows.map((e) =>
        e.kind === "image" ? (
          <a key={e.evidence_id} href={url(e.evidence_id)} target="_blank" rel="noreferrer" title={`${e.key} · ${e.width}×${e.height} · ${Math.round(e.bytes / 1024)} KB`}>
            <img src={url(e.evidence_id)} alt={e.key} loading="lazy" style={{ height: 72, border: "1px solid var(--border)", borderRadius: 4 }} />
          </a>
        ) : (
          <a key={e.evidence_id} className="badge info" href={url(e.evidence_id)} target="_blank" rel="noreferrer">{e.key}</a>
        ),
      )}
    </div>
  );
}

export function Journeys({ journeys, evidence, url }: { journeys: Journey[]; evidence: EvidenceRow[]; url: (id: string) => string }) {
  if (!journeys.length) return null;
  return (
    <div className="panel">
      <h2>Agent journeys</h2>
      {journeys.map((j, i) => (
        <div key={i} style={{ marginBottom: "1rem" }}>
          <div><strong>{j.task}</strong></div>
          <div className="small">
            {OUTCOME_NAMES[j.outcome] ?? j.outcome}
            {j.steps != null && <span className="muted"> · {j.steps} steps</span>}
            {j.door && <span className="muted"> · {j.door} door</span>}
            {j.stop_reason && <span className="muted"> · {j.stop_reason}</span>}
          </div>
          {j.blockers.length > 0 && (
            <div className="pill-row" style={{ marginTop: ".3rem" }}>
              {j.blockers.map((b) => <span key={b} className="badge medium">{b.replace(/_/g, " ")}</span>)}
            </div>
          )}
          <EvidenceThumbs keys={j.evidence} evidence={evidence} url={url} />
        </div>
      ))}
    </div>
  );
}

export function Findings({ findings, evidence, url }: { findings: Finding[]; evidence: EvidenceRow[]; url: (id: string) => string }) {
  const [showPassed, setShowPassed] = useState(false);
  const sorted = [...findings].sort((a, b) => (RESULT_ORDER[a.result] ?? 9) - (RESULT_ORDER[b.result] ?? 9) || SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const shown = showPassed ? sorted : sorted.filter((f) => f.result === "fail" || f.result === "partial");
  const passed = findings.length - findings.filter((f) => f.result === "fail" || f.result === "partial").length;
  return (
    <div className="panel">
      <div style={{ display: "flex", alignItems: "baseline", gap: "1rem" }}>
        <h2 style={{ marginRight: "auto" }}>What to fix</h2>
        {passed > 0 && <label className="small"><input type="checkbox" checked={showPassed} onChange={(e) => setShowPassed(e.target.checked)} /> Show {passed} passed / not tested</label>}
      </div>
      {shown.length === 0 && <p className="muted">Nothing failed.</p>}
      {shown.map((f, i) => (
        <div key={`${f.check_id}-${i}`} style={{ borderTop: i ? "1px solid var(--border)" : undefined, padding: ".75rem 0" }}>
          <div style={{ display: "flex", gap: ".5rem", alignItems: "center", flexWrap: "wrap" }}>
            <span className={`badge ${SEVERITY_BADGE[f.severity]}`}>{f.severity}</span>
            <span className={`badge ${f.result === "pass" ? "low" : f.result === "fail" ? "critical" : "medium"}`}>{f.result.replace("_", " ")}</span>
            <code className="small">{f.check_id}</code>
            {f.conversion_lever && <span className="badge info" title="Conversion lever">{f.conversion_lever.replace(/_/g, " ")}</span>}
            {f.url && <span className="muted small">{f.url}</span>}
          </div>
          {f.actual && <p style={{ margin: ".4rem 0 0" }}>{f.actual}</p>}
          {f.recommendation && <p style={{ margin: ".3rem 0 0" }}><strong>Fix:</strong> {f.recommendation}</p>}
          {f.impact && <p className="muted small" style={{ margin: ".3rem 0 0" }}>Why it matters: {f.impact}</p>}
          {(f.test_performed || f.expected) && (
            <p className="muted small" style={{ margin: ".3rem 0 0" }}>
              {f.test_performed && <>Test: {f.test_performed}. </>}{f.expected && <>Expected: {f.expected}. </>}Confidence {Math.round(f.confidence * 100)}%.
            </p>
          )}
          <EvidenceThumbs keys={f.evidence} evidence={evidence} url={url} />
        </div>
      ))}
    </div>
  );
}

/** The full report for one run. */
export function RunReport({ detail, evidenceUrl, admin }: { detail: RunDetail; evidenceUrl: (id: string) => string; admin?: boolean }) {
  const { run, evidence } = detail;
  const result = run.result;
  return (
    <div>
      <p className="muted small" style={{ marginTop: 0 }}>
        {result?.agent?.id ?? run.agent_id}{result?.agent?.model ? ` (${result.agent.model})` : ""} · {run.depth} scan · {fmtDate(run.completed_at ?? run.created_at)}
        {admin && <> · {run.runner_kind} runner{run.operator ? ` · ${run.operator}` : ""} · {run.merchant_id ? <>merchant <code>{run.merchant_id}</code></> : "no merchant (admin only)"}</>}
        {" "}<RunStatus r={run} />
      </p>
      {run.status === "failed" && <div className="banner error">The run failed: {run.error}</div>}
      {result?.summary && <p>{result.summary}</p>}
      {run.score && <ScoreSummary score={run.score} />}
      {result && <Findings findings={result.findings} evidence={evidence} url={evidenceUrl} />}
      {result && <Journeys journeys={result.journeys} evidence={evidence} url={evidenceUrl} />}
      {run.score && <CategoryTable score={run.score} />}
      {admin && result?.static && Object.keys(result.static).length > 0 && (
        <div className="panel">
          <h2>Static checks</h2>
          <pre className="small" style={{ whiteSpace: "pre-wrap", margin: 0 }}>{JSON.stringify(result.static, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}
