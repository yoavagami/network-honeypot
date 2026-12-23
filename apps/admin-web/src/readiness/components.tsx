import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { CategoryBreakdown, FixFirst, HowScoringWorks, JourneyFunnel } from "./explain.js";
import { FixWithAI, can } from "./fixWithAi.js";
import type { DeleteResult, Entitlements, EvidenceRow, Finding, FixEvent, FixPrompt, Journey, RunDetail, RunRow, Score, Severity } from "./api.js";

/** Shared readiness views: the admin and merchant pages show the same report, from different APIs. */

export const LEVEL_NAMES: Record<number, string> = {
  0: "Blocked at the door", 1: "Shop loads", 2: "Can search", 3: "Reaches products", 4: "Reaches checkout", 5: "Completes a purchase",
};
/** Agent checkout protocol (UCP / ACP): plain name plus what it means, weakest to strongest. */
const PROTOCOL_INFO: Record<string, { name: string; help: string }> = {
  none: { name: "Not offered", help: "No UCP or ACP file: agents can only shop by clicking through the pages." },
  declared: { name: "Declared, not tested", help: "The site publishes a UCP or ACP file, but we haven't checked that it works." },
  validated: { name: "Validated", help: "The protocol file is well-formed and its endpoints answer." },
  verified: { name: "Verified", help: "An agent completed a purchase through the protocol." },
};
const PROTOCOL_INTRO = "Agent checkout protocol (UCP / ACP): a direct machine path to buy, without clicking through pages.";

/**
 * A label with an explanation that opens on click or tap (and Enter/Space), closes on Escape or a click
 * elsewhere. Unlike a title tooltip it works on touch and keyboard, and it never triggers a row link.
 */
export function InfoTip({ label, children, width = 300 }: { label: ReactNode; children: ReactNode; width?: number }) {
  // Fixed to the viewport, so panels that scroll sideways (tables) don't clip it.
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const id = useId();
  const open = pos !== null;
  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const w = Math.min(width, window.innerWidth - 16);
    setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) });
  };
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) { setPos(null); if (e instanceof KeyboardEvent) btn.current?.focus(); }
    };
    const hide = () => setPos(null);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close);
      window.removeEventListener("scroll", hide, true); window.removeEventListener("resize", hide);
    };
  }, [open]);
  return (
    <span className="infotip" ref={ref}>
      <button type="button" ref={btn} className="infotip-trigger" aria-expanded={open} aria-controls={id}
        onClick={(e) => { e.stopPropagation(); open ? setPos(null) : place(); }}>
        {label}<span className="infotip-icon" aria-hidden="true">i</span>
      </button>
      {pos && <span id={id} role="note" className="infotip-pop" style={{ width: Math.min(width, window.innerWidth - 16), top: pos.top, left: pos.left }}>{children}</span>}
    </span>
  );
}

/** Every value, weakest to strongest, with the current one marked: the explanation behind the protocol column. */
function ProtocolExplainer({ level }: { level?: string }) {
  return (
    <>
      <strong>Agent checkout protocol (UCP / ACP)</strong>
      <span style={{ display: "block", margin: ".25rem 0 .5rem" }}>{PROTOCOL_INTRO.replace(/^Agent checkout protocol \(UCP \/ ACP\): /, "")}</span>
      {Object.entries(PROTOCOL_INFO).map(([k, v]) => (
        <span key={k} style={{ display: "block", marginBottom: ".3rem", opacity: level && k !== level ? 0.65 : 1 }}>
          {k === level ? "▸ " : ""}<strong>{v.name}</strong>: {v.help}
        </span>
      ))}
      <span style={{ display: "block", marginTop: ".4rem" }} className="muted">It counts for little in the score: what agents can do on your normal pages matters far more today.</span>
    </>
  );
}

export function ProtocolLabel({ level }: { level: string | null | undefined }) {
  if (!level) return <span className="muted">–</span>;
  const info = PROTOCOL_INFO[level];
  return <InfoTip label={info?.name ?? level}><ProtocolExplainer level={level} /></InfoTip>;
}

/** The column header with the same explanation, for tables. */
export function ProtocolHeader() {
  return <InfoTip label="Agent checkout protocol"><ProtocolExplainer /></InfoTip>;
}

export const FOUND_HELP = "Can AI shopping engines find and understand your products? Product data readable without JavaScript, structured price and stock, sitemap and robots.txt, feeds.";
export const BOUGHT_HELP = "Can an AI agent complete a purchase? Measured by an agent actually trying: getting in, choosing the product and size, cart and checkout.";

/**
 * Row props that open `to` on click or Enter, so the whole row is the link (the site name stays a real link
 * for middle-click and screen readers). Clicks on links, buttons and inputs inside the row keep their own action.
 */
export function useRowLink() {
  const navigate = useNavigate();
  return (to: string) => ({
    className: "row-link",
    tabIndex: 0,
    onClick: (e: React.MouseEvent) => {
      if ((e.target as HTMLElement).closest("a, button, input, select, textarea, .infotip")) return;
      if (e.metaKey || e.ctrlKey) window.open(to, "_blank");
      else navigate(to);
    },
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" && e.target === e.currentTarget) navigate(to); },
  });
}
const OUTCOME_NAMES: Record<string, string> = {
  completed_purchase: "Completed a purchase", reached_checkout: "Reached checkout", reached_checkout_login: "Reached checkout (sign-in first)",
  reached_cart: "Reached the cart", blocked_at_checkout: "Blocked at checkout", blocked_at_add_to_cart: "Blocked at add to cart",
  reached_product: "Reached a product", blocked_at_search: "Blocked at search", blocked_at_entry: "Blocked at the door", not_run: "Not run", error: "Error",
};
const SEVERITY_BADGE: Record<Severity, string> = { critical: "critical", major: "high", minor: "medium", info: "info" };
const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, major: 1, minor: 2, info: 3 };
const RESULT_ORDER: Record<string, number> = { fail: 0, partial: 1, not_tested: 2, pass: 3, not_applicable: 4 };

export const fmtBytes = (n: number) =>
  n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
export const deletedMessage = (r: DeleteResult) =>
  `Deleted ${r.deleted} screenshot${r.deleted === 1 ? "" : "s"} (${fmtBytes(r.bytes_freed)} freed).${r.failed ? ` ${r.failed} could not be deleted; try again.` : ""}`;

/** A button that asks once more inline ("Sure? Yes / No") before doing something that can't be undone. */
export function ConfirmButton({ label, confirmLabel, onConfirm, disabled }: { label: string; confirmLabel?: string; onConfirm: () => void | Promise<void>; disabled?: boolean }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!asking) return <button type="button" className="small" disabled={disabled} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <span className="small">
      {confirmLabel ?? "Delete for good?"}{" "}
      <button type="button" className="small" disabled={busy} onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); setAsking(false); } }}>Yes, delete</button>{" "}
      <button type="button" className="small" disabled={busy} onClick={() => setAsking(false)}>No</button>
    </span>
  );
}

/** All screenshots of a run, with select-and-delete (to save storage). */
export function ScreenshotsPanel({ evidence, url, onDelete }: {
  evidence: EvidenceRow[]; url: (id: string) => string; onDelete?: (scope: { evidence_ids: string[] } | "run") => Promise<DeleteResult>;
}) {
  const images = evidence.filter((e) => e.kind === "image");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<string | null>(null);
  if (!images.length && !msg) return null;
  const total = images.reduce((n, e) => n + e.bytes, 0);
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const run = async (scope: { evidence_ids: string[] } | "run") => {
    setMsg(null);
    try { setMsg(deletedMessage(await onDelete!(scope))); setSelected(new Set()); }
    catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <div className="panel">
      <div style={{ display: "flex", alignItems: "baseline", gap: ".75rem", flexWrap: "wrap" }}>
        <h2 style={{ marginRight: "auto" }}>Screenshots</h2>
        <span className="muted small">{images.length} · {fmtBytes(total)}</span>
        {onDelete && images.length > 0 && (
          <>
            <ConfirmButton label={`Delete selected (${selected.size})`} disabled={!selected.size} onConfirm={() => run({ evidence_ids: [...selected] })} />
            <ConfirmButton label="Delete all of this run" confirmLabel={`Delete all ${images.length} screenshots of this run?`} onConfirm={() => run("run")} />
          </>
        )}
      </div>
      {msg && <p className="small">{msg}</p>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: ".6rem" }}>
        {images.map((e) => (
          <label key={e.evidence_id} style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: ".2rem" }}>
            <a href={url(e.evidence_id)} target="_blank" rel="noreferrer">
              <img src={url(e.evidence_id)} alt={e.key} loading="lazy" style={{ height: 96, border: `2px solid ${selected.has(e.evidence_id) ? "var(--accent)" : "var(--border)"}`, borderRadius: 4 }} />
            </a>
            <span className="small muted">
              {onDelete && <input type="checkbox" checked={selected.has(e.evidence_id)} onChange={() => toggle(e.evidence_id)} />} {e.key} · {fmtBytes(e.bytes)}
            </span>
          </label>
        ))}
      </div>
      {onDelete && <p className="small muted">Deleted screenshots are removed from storage for good. The findings stay.</p>}
    </div>
  );
}

export const fmtDate = (s: string | null | undefined) => (s ? new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "–");
export const scoreColor = (n: number | null | undefined) =>
  n == null ? "var(--text-muted)" : n >= 75 ? "var(--low)" : n >= 50 ? "var(--medium)" : n >= 30 ? "var(--high)" : "var(--critical)";

export function ScoreNumber({ value, size = "1.6rem" }: { value: number | null | undefined; size?: string }) {
  return <span style={{ fontSize: size, fontWeight: 700, color: scoreColor(value) }}>{value ?? "–"}</span>;
}

export function LevelBadge({ level }: { level: number | null | undefined }) {
  if (level == null) return <span className="muted">–</span>;
  const cls = level >= 4 ? "low" : level >= 3 ? "medium" : level >= 1 ? "high" : "critical";
  return <span className={`badge ${cls}`} title={`L${level}`}>{LEVEL_NAMES[level]}</span>;
}

export function RunStatus({ r }: { r: Pick<RunRow, "status" | "beta" | "error"> }) {
  return (
    <>
      {r.status !== "completed" && <span className={`badge ${r.status === "failed" ? "critical" : "info"}`} title={r.error ?? undefined}>{r.status}</span>}
      {r.beta && <span className="badge info" title="Captured before ingestion existed (2026-12-23 field tests); rescored by the server">beta</span>}
    </>
  );
}

/** The two headline questions: can AI engines find the products, can an agent buy. */
export function FoundBought({ score }: { score: Score }) {
  if (!score.found || !score.bought) return null;
  const card = (g: NonNullable<Score["found"]>) => (
    <div className="stat-card" title={g.caps.join(" · ") || undefined}>
      <div className="label">{g.label}</div>
      <div className="value"><ScoreNumber value={g.score} /><span className="muted small"> / 100</span></div>
      <div className="small muted" style={{ marginTop: ".25rem" }}>{g.question}</div>
      {g.caps.length > 0 && <div className="small" style={{ color: "var(--high)", marginTop: ".25rem" }}>Capped: {g.caps.join(" · ")}</div>}
    </div>
  );
  return <div className="stat-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))" }}>{card(score.bought)}{card(score.found)}</div>;
}

/** Header cards: Found and Bought (when the plan shows them), then overall, web door, protocol door, confidence. */
export function ScoreSummary({ score, entitlements }: { score: Score; entitlements?: Entitlements }) {
  return (
    <>
      {can(entitlements, "found_bought_scores") && <FoundBought score={score} />}
      <div className="stat-grid">
        <div className="stat-card"><div className="label">Agent readiness</div><div className="value"><ScoreNumber value={score.overall} /><span className="muted small"> / 100</span></div></div>
        <div className="stat-card"><div className="label" title="How far a browser-based AI agent got in your shop">How far agents get</div><div className="value" style={{ fontSize: "1.1rem" }}>{score.web_level == null ? "–" : LEVEL_NAMES[score.web_level]}</div></div>
        <div className="stat-card"><div className="label">Agent checkout protocol (UCP / ACP)</div><div className="value" style={{ fontSize: "1.1rem" }}><ProtocolLabel level={score.protocol_level} /></div></div>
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
export function RunReport({ detail, evidenceUrl, admin, onDeleteImages, buildFixPrompt }: {
  detail: RunDetail; evidenceUrl: (id: string) => string; admin?: boolean;
  /** Present when the viewer may delete screenshots. */
  onDeleteImages?: (scope: { evidence_ids: string[] } | "run") => Promise<DeleteResult>;
  /** Builds the "Fix with AI" prompt on the server. */
  buildFixPrompt?: (findings: number[], event: FixEvent) => Promise<FixPrompt>;
}) {
  const { run, evidence } = detail;
  const result = run.result;
  // Runs scored with the current rubric come with a full breakdown; older ones fall back to the plain tables.
  const explained = Boolean(run.score?.gains && run.score.categories.some((c) => c.items));
  return (
    <div>
      <p className="muted small" style={{ marginTop: 0 }}>
        {result?.agent?.id ?? run.agent_id}{result?.agent?.model ? ` (${result.agent.model})` : ""} · {run.depth} scan · {fmtDate(run.completed_at ?? run.created_at)}
        {admin && <> · {run.runner_kind} runner{run.operator ? ` · ${run.operator}` : ""} · {run.merchant_id ? <>merchant <code>{run.merchant_id}</code></> : "no merchant (admin only)"}</>}
        {" "}<RunStatus r={run} />
      </p>
      {run.status === "failed" && <div className="banner error">The run failed: {run.error}</div>}
      {result?.summary && <p>{result.summary}</p>}
      {run.score && <ScoreSummary score={run.score} entitlements={detail.entitlements} />}
      {result && <JourneyFunnel journeys={result.journeys} />}
      {result && run.score && explained && detail.fixes && buildFixPrompt && can(detail.entitlements, "fix_with_ai")
        ? <FixWithAI fixes={detail.fixes} findings={result.findings} score={run.score} rubric={detail.rubric} evidence={evidence} url={evidenceUrl}
            build={buildFixPrompt} entitlements={detail.entitlements} site={run.host} />
        : result && run.score && explained
        ? <FixFirst findings={result.findings} score={run.score} rubric={detail.rubric} evidence={evidence} url={evidenceUrl} />
        : result && <Findings findings={result.findings} evidence={evidence} url={evidenceUrl} />}
      {run.score && (explained ? <CategoryBreakdown score={run.score} rubric={detail.rubric} findings={result?.findings ?? []} /> : <CategoryTable score={run.score} />)}
      {result && (result.journeys.length > 1 || result.journeys.some((j) => j.evidence.length > 0)) && <Journeys journeys={result.journeys} evidence={evidence} url={evidenceUrl} />}
      <ScreenshotsPanel evidence={evidence} url={evidenceUrl} onDelete={onDeleteImages} />
      {run.score && explained && <HowScoringWorks score={run.score} rubric={detail.rubric} />}
      {admin && result?.static && Object.keys(result.static).length > 0 && (
        <div className="panel">
          <h2>Static checks</h2>
          <pre className="small" style={{ whiteSpace: "pre-wrap", margin: 0 }}>{JSON.stringify(result.static, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}
