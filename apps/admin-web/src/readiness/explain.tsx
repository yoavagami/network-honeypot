import { useState } from "react";
import type { CategoryGuide, EvidenceRow, Finding, FixItem, Journey, Rubric, Score, ScoreItem } from "./api.js";

/**
 * The merchant's view of a report: where agents drop out of the purchase funnel, what to fix first
 * (ranked by score points gained, computed by the server), and each category explained on click.
 */

const scoreColor = (n: number | null | undefined) =>
  n == null ? "var(--text-muted)" : n >= 75 ? "var(--low)" : n >= 50 ? "var(--medium)" : n >= 30 ? "var(--high)" : "var(--critical)";

// ------------------------------------------------------------------ funnel

const STAGES = ["Open the shop", "Search", "Product page", "Add to cart", "Checkout", "Pay"] as const;
type StageState = "done" | "partial" | "stopped" | "not_reached" | "not_attempted";

/** Where the best journey got to: the last stage done, and how the next one went. */
function funnelFor(outcome: string): StageState[] {
  const s = (done: number, next: StageState, rest: StageState = "not_reached"): StageState[] =>
    STAGES.map((_, i) => (i < done ? "done" : i === done ? next : rest));
  switch (outcome) {
    case "completed_purchase": return s(6, "done");
    case "reached_checkout": return s(5, "not_attempted");
    case "reached_checkout_login": { const f = s(4, "partial"); f[5] = "not_attempted"; return f; }
    case "blocked_at_checkout": return s(4, "stopped");
    case "reached_cart": return s(4, "not_reached");
    case "blocked_at_add_to_cart": return s(3, "stopped");
    case "reached_product": return s(3, "not_reached");
    case "blocked_at_search": return s(1, "stopped");
    case "blocked_at_entry": return s(0, "stopped");
    default: return STAGES.map(() => "not_reached");
  }
}

const STATE_STYLE: Record<StageState, { bg: string; fg: string; label: string }> = {
  done: { bg: "#10281c", fg: "#5fd08a", label: "Agent got through" },
  partial: { bg: "#2e2410", fg: "#e0a12c", label: "Got through, with friction" },
  stopped: { bg: "#2e1414", fg: "#e0672c", label: "Agent stopped here" },
  not_reached: { bg: "transparent", fg: "var(--text-muted)", label: "Not reached" },
  not_attempted: { bg: "transparent", fg: "var(--text-muted)", label: "Not attempted: our agent stops before paying on shops it doesn't own" },
};

const ORDER = ["completed_purchase", "reached_checkout", "reached_checkout_login", "blocked_at_checkout", "reached_cart", "blocked_at_add_to_cart", "reached_product", "blocked_at_search", "blocked_at_entry"];

export function JourneyFunnel({ journeys }: { journeys: Journey[] }) {
  const best = [...journeys].filter((j) => ORDER.includes(j.outcome)).sort((a, b) => ORDER.indexOf(a.outcome) - ORDER.indexOf(b.outcome))[0];
  if (!best) return null;
  const states = funnelFor(best.outcome);
  const stopAt = states.findIndex((st) => st === "stopped" || st === "partial");
  return (
    <div className="panel">
      <h2 style={{ marginBottom: ".25rem" }}>How far an AI shopping agent gets</h2>
      <p className="small muted" style={{ marginTop: 0 }}>
        Our agent tried: <em>{best.task}</em>{best.steps != null ? ` (${best.steps} steps)` : ""}.
      </p>
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${STAGES.length}, 1fr)`, gap: ".35rem" }}>
        {STAGES.map((name, i) => {
          const st = STATE_STYLE[states[i]!];
          return (
            <div key={name} title={st.label} style={{ background: st.bg, color: st.fg, border: `1px solid ${states[i] === "not_reached" || states[i] === "not_attempted" ? "var(--border)" : st.bg}`, borderStyle: states[i] === "not_attempted" ? "dashed" : "solid", borderRadius: 6, padding: ".5rem .4rem", textAlign: "center" }}>
              <div style={{ fontSize: ".72rem", textTransform: "uppercase", letterSpacing: ".03em", opacity: 0.8 }}>{i + 1}</div>
              <div style={{ fontWeight: 600, fontSize: ".85rem" }}>{name}</div>
              <div style={{ fontSize: ".7rem", marginTop: ".15rem" }}>{states[i] === "done" ? "✓" : states[i] === "stopped" ? "✕ stopped" : states[i] === "partial" ? "! friction" : states[i] === "not_attempted" ? "not attempted" : "–"}</div>
            </div>
          );
        })}
      </div>
      {(stopAt >= 0 || best.blockers.length > 0) && (
        <p className="small" style={{ marginBottom: 0 }}>
          {stopAt >= 0 && <><strong>{states[stopAt] === "stopped" ? "Stopped at" : "Friction at"} {STAGES[stopAt]!.toLowerCase()}</strong>{best.stop_reason ? `: ${best.stop_reason}` : ""}. </>}
          {best.blockers.length > 0 && <>What got in the way: {best.blockers.map((b) => b.replace(/_/g, " ")).join(", ")}.</>}
        </p>
      )}
      {states[5] === "not_attempted" && (
        <p className="small muted" style={{ marginBottom: 0 }}>Payment isn't attempted: on shops we don't own, our agent stops at the payment form.</p>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ fix first

const SEVERITY_BADGE: Record<string, string> = { critical: "critical", major: "high", minor: "medium", info: "info" };
const RESULT_WORD: Record<string, string> = { pass: "Passed", partial: "Partly passed", fail: "Failed", not_tested: "Not tested", not_applicable: "Not applicable" };

function EvidenceLinks({ keys, evidence, url }: { keys: string[]; evidence: EvidenceRow[]; url: (id: string) => string }) {
  const rows = keys.map((k) => evidence.find((e) => e.key === k)).filter((e): e is EvidenceRow => Boolean(e));
  if (!rows.length) return null;
  return (
    <div className="pill-row" style={{ marginTop: ".4rem" }}>
      {rows.map((e) => e.kind === "image"
        ? <a key={e.evidence_id} href={url(e.evidence_id)} target="_blank" rel="noreferrer"><img src={url(e.evidence_id)} alt={e.key} loading="lazy" style={{ height: 72, border: "1px solid var(--border)", borderRadius: 4 }} /></a>
        : <a key={e.evidence_id} className="badge info" href={url(e.evidence_id)} target="_blank" rel="noreferrer">{e.key}</a>)}
    </div>
  );
}

export function FindingCard({ f, gain, guide, evidence, url }: { f: Finding; gain?: number; guide?: CategoryGuide; evidence: EvidenceRow[]; url: (id: string) => string }) {
  return (
    <div style={{ padding: ".75rem 0", borderTop: "1px solid var(--border)" }}>
      <div style={{ display: "flex", gap: ".5rem", alignItems: "center", flexWrap: "wrap" }}>
        {gain != null && gain > 0 && <span className="badge low" title="Overall score points gained if this passes" style={{ fontSize: ".8rem" }}>+{gain} points</span>}
        <span className={`badge ${SEVERITY_BADGE[f.severity]}`}>{f.severity}</span>
        <span className="small">{RESULT_WORD[f.result] ?? f.result}</span>
        {guide && <span className="small muted">· {guide.label}</span>}
        <code className="small muted">{f.check_id}</code>
      </div>
      {f.actual && <p style={{ margin: ".4rem 0 0" }}>{f.actual}</p>}
      {f.recommendation && <p style={{ margin: ".3rem 0 0" }}><strong>Fix:</strong> {f.recommendation}</p>}
      {f.impact && <p className="small muted" style={{ margin: ".3rem 0 0" }}>Why it matters: {f.impact}</p>}
      {(f.test_performed || f.expected) && (
        <p className="small muted" style={{ margin: ".3rem 0 0" }}>
          {f.test_performed && <>How we tested: {f.test_performed}. </>}{f.expected && <>Expected: {f.expected}. </>}
        </p>
      )}
      <EvidenceLinks keys={f.evidence} evidence={evidence} url={url} />
    </div>
  );
}

/** Failed and partly passed checks, biggest score gain first. */
export function FixFirst({ findings, score, rubric, evidence, url }: { findings: Finding[]; score: Score; rubric?: Rubric; evidence: EvidenceRow[]; url: (id: string) => string }) {
  const [showPassed, setShowPassed] = useState(false);
  const guide = (id: string) => rubric?.categories.find((c) => c.id === id);
  const gainOf = new Map((score.gains ?? []).map((g) => [g.finding, g.gain]));
  const open = findings.map((f, i) => ({ f, i })).filter(({ f }) => f.result === "fail" || f.result === "partial")
    .sort((a, b) => (gainOf.get(b.i) ?? 0) - (gainOf.get(a.i) ?? 0));
  const rest = findings.map((f, i) => ({ f, i })).filter(({ f }) => f.result !== "fail" && f.result !== "partial");
  const total = open.reduce((n, { i }) => n + (gainOf.get(i) ?? 0), 0);
  return (
    <div className="panel">
      <h2 style={{ marginBottom: ".25rem" }}>What to fix first</h2>
      <p className="small muted" style={{ marginTop: 0 }}>
        {open.length
          ? <>Ranked by how many points each fix adds to your score{total > 0 && score.overall != null ? <> (fixing all of these: about {Math.min(100, score.overall + total)}, from {score.overall})</> : null}.</>
          : "Nothing failed in this scan."}
      </p>
      {open.map(({ f, i }) => <FindingCard key={i} f={f} gain={gainOf.get(i)} guide={guide(f.category)} evidence={evidence} url={url} />)}
      {rest.length > 0 && (
        <label className="small" style={{ display: "block", marginTop: ".75rem" }}>
          <input type="checkbox" checked={showPassed} onChange={(e) => setShowPassed(e.target.checked)} /> Show what passed ({rest.length})
        </label>
      )}
      {showPassed && rest.map(({ f, i }) => <FindingCard key={i} f={f} guide={guide(f.category)} evidence={evidence} url={url} />)}
    </div>
  );
}

// ------------------------------------------------------------------ categories, click to explain

const OUTCOME_PLAIN: Record<string, string> = {
  completed_purchase: "completed a purchase", reached_checkout: "reached checkout", reached_checkout_login: "reached checkout, but had to sign in first",
  blocked_at_checkout: "was stopped at checkout", reached_cart: "reached the cart", blocked_at_add_to_cart: "couldn't add to cart",
  reached_product: "reached a product page", blocked_at_search: "couldn't search", blocked_at_entry: "was blocked at the door",
};

function itemText(it: ScoreItem, findings: Finding[]) {
  if (it.source === "journey") return `Our agent's purchase attempt ${OUTCOME_PLAIN[String(it.ref)] ?? it.ref}`;
  const f = findings[Number(it.ref)];
  return f?.actual ? f.actual : it.label;
}

function howCalculated(items: ScoreItem[], score: number, uncapped: number | null | undefined) {
  const n = { pass: 0, partial: 0, fail: 0 };
  items.forEach((it) => n[it.result]++);
  const parts = [n.pass && `${n.pass} passed`, n.partial && `${n.partial} partly passed (counts half)`, n.fail && `${n.fail} failed`].filter(Boolean).join(", ");
  const head = items.length === 1 ? `Based on 1 piece of evidence: ${parts}.` : `Weighted average of ${items.length} pieces of evidence: ${parts}.`;
  const capped = uncapped != null && uncapped > score ? ` That gives ${uncapped}, capped at ${score} because a critical check failed.` : "";
  return head + capped;
}

const RESULT_COLOR: Record<string, string> = { pass: "var(--low)", partial: "var(--medium)", fail: "var(--critical)" };

function CategoryRow({ c, g, findings, open, onToggle }: { c: Score["categories"][number]; g?: CategoryGuide; findings: Finding[]; open: boolean; onToggle: () => void }) {
  const items = c.items ?? [];
  const totalWeight = items.reduce((n, it) => n + it.weight, 0) || 1;
  return (
    <div style={{ borderTop: "1px solid var(--border)" }}>
      <button type="button" onClick={onToggle} aria-expanded={open}
        style={{ all: "unset", cursor: "pointer", display: "grid", gridTemplateColumns: "1.2rem 1fr 130px 90px", gap: ".75rem", alignItems: "center", width: "100%", padding: ".65rem 0" }}>
        <span className="muted">{open ? "▾" : "▸"}</span>
        <span>
          <strong>{g?.label ?? c.name}</strong>
          <span className="small muted" style={{ display: "block" }}>{g?.question}</span>
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: ".5rem" }}>
          <span style={{ width: 70, height: 6, background: "var(--border)", borderRadius: 3 }}>
            <span style={{ display: "block", width: `${c.score ?? 0}%`, height: 6, borderRadius: 3, background: scoreColor(c.score) }} />
          </span>
          <strong style={{ color: scoreColor(c.score) }}>{c.score}</strong>
        </span>
        <span className="small" style={{ color: c.points_available ? "var(--low)" : "var(--text-muted)" }}>
          {c.points_available ? `up to +${c.points_available}` : "nothing to gain"}
        </span>
      </button>
      {open && (
        <div style={{ padding: "0 0 1rem 1.95rem" }}>
          {g && (
            <>
              <p style={{ margin: "0 0 .35rem" }}><strong>What we check:</strong> {g.what}</p>
              <p style={{ margin: "0 0 .75rem" }}><strong>Why it matters:</strong> {g.why}</p>
            </>
          )}
          <p style={{ margin: "0 0 .4rem" }}><strong>How this score was calculated:</strong> {c.score != null && howCalculated(items, c.score, c.uncapped)}</p>
          <table className="small" style={{ marginBottom: ".5rem" }}>
            <thead><tr><th>Evidence</th><th>Result</th><th title="How much this piece counts within the category">Counts for</th></tr></thead>
            <tbody>
              {items.map((it, k) => (
                <tr key={k}>
                  <td>{itemText(it, findings)}{it.source === "finding" && <code className="muted" style={{ marginLeft: ".4rem" }}>{it.label}</code>}</td>
                  <td style={{ color: RESULT_COLOR[it.result] }}>{RESULT_WORD[it.result]}</td>
                  <td>{Math.round((100 * it.weight) / totalWeight)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted" style={{ margin: 0 }}>
            This category is {c.weight}% of the overall score for {g ? "a shop" : "this site type"}.
            {c.points_available ? ` Bringing it to 100 would add about ${c.points_available} points overall.` : ""}
          </p>
        </div>
      )}
    </div>
  );
}

export function CategoryBreakdown({ score, rubric, findings, fixes = [] }: { score: Score; rubric?: Rubric; findings: Finding[]; fixes?: FixItem[] }) {
  const zeroPoint = (id: string) => (score.info_only ?? []).map((i) => ({ i, f: findings[i] })).filter((x) => x.f?.category === id);
  const [open, setOpen] = useState<string | null>(null);
  const guide = (id: string) => rubric?.categories.find((c) => c.id === id);
  const relevant = score.categories.filter((c) => c.weight > 0 || c.findings > 0);
  const tested = relevant.filter((c) => c.score != null).sort((a, b) => (b.points_available ?? 0) - (a.points_available ?? 0));
  const untested = relevant.filter((c) => c.score == null);
  return (
    <div className="panel">
      <h2 style={{ marginBottom: ".25rem" }}>Score breakdown</h2>
      <p className="small muted" style={{ marginTop: 0 }}>Click a category to see what it checks, why it matters, and exactly how its score was calculated. Biggest opportunity first.</p>
      <div className="small muted" style={{ display: "grid", gridTemplateColumns: "1.2rem 1fr 130px 90px", gap: ".75rem", paddingBottom: ".25rem" }}>
        <span /><span>Category</span><span>Score</span><span>Potential</span>
      </div>
      {tested.map((c) => <CategoryRow key={c.id} c={c} g={guide(c.id)} findings={findings} open={open === c.id} onToggle={() => setOpen(open === c.id ? null : c.id)} />)}
      {untested.length > 0 && (
        <div style={{ borderTop: "1px solid var(--border)", paddingTop: ".75rem" }}>
          <strong className="small">Not checked in this scan</strong>
          <p className="small muted" style={{ margin: ".25rem 0 0" }}>These don't count toward the score until a scan covers them.</p>
          <ul className="small" style={{ margin: ".4rem 0 0", paddingLeft: "1.1rem" }}>
            {untested.map((c) => {
              const g = guide(c.id);
              const zp = zeroPoint(c.id);
              return (
                <li key={c.id} style={{ marginBottom: ".35rem" }}>
                  <strong>{g?.label ?? c.name}</strong>: {g?.what ?? g?.question}
                  {zp.map(({ i, f }) => (
                    <span key={i} style={{ display: "block", marginTop: ".15rem" }}>
                      We saw: {f!.actual} <span className="muted">(0 points)</span>. {fixes.find((x) => x.finding === i)?.why ?? ""}
                    </span>
                  ))}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

export function HowScoringWorks({ score, rubric }: { score: Score; rubric?: Rubric }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="panel">
      <button type="button" onClick={() => setOpen(!open)} style={{ all: "unset", cursor: "pointer", fontWeight: 600 }}>{open ? "▾" : "▸"} How scoring works</button>
      {open && (
        <div className="small" style={{ marginTop: ".5rem" }}>
          <p>Our agent visits your shop the way a shopper's AI agent would, tries to buy something, and runs checks along the way. Every score comes from that evidence; nothing is estimated.</p>
          <ul style={{ paddingLeft: "1.1rem" }}>
            <li><strong>Checks</strong> pass (counts fully), partly pass (counts half) or fail (counts nothing). Serious problems weigh more: critical 5, major 3, minor 2, info 1. A passed check weighs 3. Each is scaled by how sure we are.</li>
            <li><strong>The purchase attempt</strong> counts as strong evidence (weight 5) for getting in, search &amp; cart, and checkout, depending on how far the agent got.</li>
            <li><strong>Category score</strong> = weighted average of its evidence, 0–100. A critical failure caps that category at {rubric?.caps.criticalInCategory ?? 40}.</li>
            {(rubric?.groups ?? []).map((g) => (
              <li key={g.id}><strong>{g.label}</strong> ({g.question.toLowerCase()}) = {Object.entries(g.weights).map(([id, w]) => `${rubric?.categories.find((c) => c.id === id)?.label ?? id} ${w}%`).join(" · ")}.</li>
            ))}
            <li><strong>Agent files with no measured effect</strong> (llms.txt, /.well-known agent files, MCP and similar) are listed but worth 0 points: AI agents rarely fetch them today.</li>
            <li><strong>Overall score</strong> = categories weighted for an online shop (getting in and checkout weigh most), counting only categories this scan tested. Caps: a critical access failure limits it to {rubric?.caps.criticalAccess ?? 60}; an agent blocked at the door to {rubric?.caps.webDoorClosed ?? 30}.</li>
            <li><strong>"+N points"</strong> on a fix is computed by rescoring the scan as if that check passed.</li>
          </ul>
          <p className="muted" style={{ marginBottom: 0 }}>Rubric {score.rubric_version}. Weights: {(rubric?.categories ?? []).filter((c) => c.weight > 0).map((c) => `${c.label} ${c.weight}%`).join(" · ")}.</p>
        </div>
      )}
    </div>
  );
}
