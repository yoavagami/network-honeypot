import { useEffect, useState } from "react";
import type { TestRun, TestRunInput, TestRunsList } from "../merchantApi.js";

/**
 * Test runs (merchant-api labRuns.ts): a signed link to a page on the merchant's own site. Whoever
 * opens it — an AI agent, or a person for a manual run — is labelled with the run until it expires
 * or is closed, and its visits, orders and outcomes show here. Used in the merchant portal (top of
 * Visits) and in the admin Merchant traffic page (every merchant, or create for the selected one).
 */
const AGENT_NAMES: Record<string, string> = {
  claude_in_chrome: "Claude in Chrome", comet: "Perplexity Comet", chatgpt_agent: "ChatGPT agent", gemini: "Gemini in Chrome", operator: "Operator", other: "Other agent",
};
const agentName = (a: string | null) => (a ? AGENT_NAMES[a] ?? a : "");
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const OUTCOME_LABEL: Record<string, string> = { confirmed_agent: "confirmed agent", confirmed_human: "confirmed human" };

function Detected({ r }: { r: TestRun }) {
  if (!r.visits) return <span className="muted">—</span>;
  const named = r.detected_agents;
  if (r.kind === "human") {
    return named.length
      ? <span className="mono">{named.join(", ")} <span className="check-pill mismatch">manual run named an agent</span></span>
      : <span className="check-pill match">no agent (correct)</span>;
  }
  if (!named.length) return <span className="check-pill mismatch">not named</span>;
  const want = r.agent && r.agent !== "other" ? norm(r.agent.replace("_in_chrome", "").replace("_agent", "")) : null;
  const ok = want ? named.some((d) => norm(d).includes(want) || want.includes(norm(d))) : null;
  return (
    <span className="mono">
      {named.join(", ")}{" "}
      {ok === true ? <span className="check-pill match">✓ matches</span> : ok === false ? <span className="check-pill mismatch">≠ {agentName(r.agent)}</span> : null}
    </span>
  );
}

const RESULT_OUTCOME: Record<string, string> = { completed: "completed", needs_takeover: "needed takeover", timeout: "timed out", agent_gave_up: "agent gave up", driver_error: "runner error" };
const VERDICT_PILL: Record<string, string> = { pass: "match", fail: "mismatch", ambiguous: "unknown", not_checked: "unknown" };

/** What the runner reported: outcome, and the order verdict checked against the payment provider. */
export function ResultCell({ r }: { r: Pick<TestRun, "result_outcome" | "result_verdict" | "result_interventions" | "result_reported_at"> }) {
  if (!r.result_reported_at) return <span className="muted" title="Nothing reported for this run yet">—</span>;
  return (
    <span className="small">
      {r.result_outcome ? RESULT_OUTCOME[r.result_outcome] ?? r.result_outcome : "reported"}
      {r.result_interventions ? <span className="muted"> · {r.result_interventions} intervention{r.result_interventions > 1 ? "s" : ""}</span> : null}
      {r.result_verdict && <div><span className={`check-pill ${VERDICT_PILL[r.result_verdict] ?? "unknown"}`} title="Order checked against the payment provider">order {r.result_verdict.replace("_", " ")}</span></div>}
    </span>
  );
}

/** Short run name: merchant labels drop the m.<merchant>. prefix. */
export const runName = (label: string) => (label.startsWith("m.") ? label.split(".").slice(2).join(".") : label);
export { agentName };

function Coverage({ c }: { c: number | null }) {
  if (c === null) return <span className="muted">—</span>;
  const pct = Math.round(c * 100);
  return <span className={`check-pill ${pct >= 100 ? "match" : "mismatch"}`} title="Of all events in this run's sessions, the share that carried the run label">{pct}%</span>;
}

export interface TestRunsSource {
  /** One page of runs, newest first; `before` = the next_before cursor of the previous page. */
  list: (before?: string) => Promise<TestRunsList>;
  /** Absent: this viewer can't create runs (an analyst, or "All merchants" in the admin view). */
  create?: (input: TestRunInput) => Promise<{ run: TestRun; link: string }>;
  close?: (label: string) => Promise<unknown>;
  /** Start-page hosts to offer: the merchant's domains. */
  hosts: string[];
}

export function TestRunsPanel({ source, showMerchant, selected, onPick, createHint, hideTitle, toolbar }: {
  source: TestRunsSource; showMerchant?: boolean; selected?: string; onPick?: (label: string | null) => void; createHint?: string;
  hideTitle?: boolean; toolbar?: React.ReactNode;
}) {
  const [data, setData] = useState<TestRunsList | null>(null);
  const [runs, setRuns] = useState<TestRun[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<"agent" | "human">("agent");
  const [agent, setAgent] = useState("claude_in_chrome");
  const [mode, setMode] = useState("");
  const [host, setHost] = useState("");
  const [path, setPath] = useState("/");
  const [scenario, setScenario] = useState("");
  const [ttl, setTtl] = useState("2");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ run: TestRun; link: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = (before?: string) => {
    if (before) setLoadingMore(true);
    return source.list(before)
      .then((d) => { setData(d); setRuns((prev) => (before ? [...prev, ...d.runs] : d.runs)); setNext(d.next_before ?? null); setError(null); })
      .catch((e) => setError(String(e.message ?? e)))
      .finally(() => setLoadingMore(false));
  };
  useEffect(() => { void load(); }, [source]);
  useEffect(() => { if (!source.hosts.includes(host)) setHost(source.hosts.find((h) => h.startsWith("test.")) ?? source.hosts[0] ?? ""); }, [source.hosts.join(",")]);

  const canCreate = Boolean(source.create) && data?.enabled !== false && data?.can_create !== false;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!source.create) return;
    setBusy(true); setError(null); setCreated(null); setCopied(false);
    try {
      const scheme = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? "http" : "https";
      const p = path.startsWith("/") ? path : `/${path}`;
      const res = await source.create({
        kind, agent: kind === "agent" ? agent : undefined, agent_mode: kind === "agent" && mode ? mode : undefined,
        start_url: `${scheme}://${host}${p}`, scenario: scenario || undefined, ttl_days: Number(ttl),
      });
      setCreated(res);
      setScenario("");
      void load();
    } catch (err: any) {
      setError(String(err.message ?? err));
    } finally {
      setBusy(false);
    }
  };
  const close = async (label: string) => {
    if (!source.close) return;
    try { await source.close(label); void load(); } catch (err: any) { setError(String(err.message ?? err)); }
  };
  const copy = (text: string) => { void navigator.clipboard?.writeText(text); setCopied(true); };

  return (
    <div className="panel">
      {!hideTitle && <h2>Test runs</h2>}
      <p className="muted small" style={{ marginTop: 0 }}>
        Create a link, open it in the agent's browser (or your own, for a manual run) and shop as usual. Everything that browser does on the
        site until the link expires — visits, the order at Pay and its outcome — is recorded under the run, so you can see how uHoney scored it.
      </p>
      {data && !data.enabled && <div className="banner warn">Test runs aren't enabled on this server (LAB_LINK_SECRET is not set).</div>}
      {canCreate ? (
        source.hosts.length === 0
          ? <div className="banner warn">Add a domain under Settings → Domains first: a test run starts on one of your own pages.</div>
          : (
            <form className="toolbar" onSubmit={submit} style={{ flexWrap: "wrap" }}>
              <select value={kind} onChange={(e) => setKind(e.target.value as "agent" | "human")} aria-label="Run type">
                <option value="agent">Agent run</option>
                <option value="human">Manual run (a person)</option>
              </select>
              {kind === "agent" && <>
                <select value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="Agent">
                  {(data?.agents ?? Object.keys(AGENT_NAMES)).map((a) => <option key={a} value={a}>{agentName(a)}</option>)}
                </select>
                <input placeholder="mode (optional, e.g. Computer)" value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Agent mode" style={{ width: 180 }} />
              </>}
              <span className="small">start at</span>
              <select value={host} onChange={(e) => setHost(e.target.value)} aria-label="Domain">
                {source.hosts.map((h) => <option key={h} value={h}>{h}</option>)}
              </select>
              <input value={path} onChange={(e) => setPath(e.target.value)} aria-label="Path" style={{ width: 160 }} />
              <input placeholder="scenario (optional)" value={scenario} onChange={(e) => setScenario(e.target.value)} aria-label="Scenario" style={{ minWidth: 200 }} />
              <select value={ttl} onChange={(e) => setTtl(e.target.value)} aria-label="Link lifetime">
                <option value="1">valid 1 day</option>
                <option value="2">valid 2 days</option>
                <option value="7">valid 7 days</option>
                <option value="30">valid 30 days</option>
              </select>
              <button type="submit" disabled={busy || !host}>Create test-run link</button>
            </form>
          )
      ) : createHint ? <p className="muted small">{createHint}</p> : null}
      {error && <div className="banner error">{error}</div>}
      {created && (
        <div className="banner">
          <div>
            Run <strong className="mono">{created.run.label}</strong> — open this link {created.run.kind === "human" ? "and shop by hand" : `in ${agentName(created.run.agent)} and give it the task`}.
            Expires {new Date(created.run.expires_at).toLocaleString()}.
          </div>
          <div style={{ marginTop: 6 }}>
            <span className="mono" style={{ userSelect: "all", wordBreak: "break-all" }}>{created.link}</span>{" "}
            <button type="button" onClick={() => copy(created.link)}>{copied ? "Copied" : "Copy"}</button>
          </div>
        </div>
      )}
      {toolbar}
      <div className="scroll-table">
      <table>
        <thead>
          <tr>
            {showMerchant && <th>Site</th>}
            <th>Run</th><th>Type</th><th title="Which agent the score named in this run's visits">Detected</th><th>Visits</th><th>Orders</th>
            <th title="What the runner reported: outcome, and the order checked against the payment provider">Result</th>
            <th title="Of all events in this run's sessions, how many carried the run label">Labelled</th><th>Created</th><th>Status</th><th></th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.label} className={selected === r.label ? "selected" : ""} onClick={() => onPick?.(selected === r.label ? null : r.label)} title={onPick ? "Open this run" : undefined}>
              {showMerchant && <td>{r.site === "honeypot" ? <span title="uHoney's own decoy shop">uhoney.shop</span> : r.company}</td>}
              <td>
                <span className="mono small">{runName(r.label)}</span>
                {r.scenario && <div className="muted small">{r.scenario}</div>}
              </td>
              <td>{r.kind === "human" ? "manual" : <>{agentName(r.agent)}{r.agent_mode ? <span className="muted"> · {r.agent_mode}</span> : null}</>}</td>
              <td><Detected r={r} /></td>
              <td>{r.visits}{r.last_seen ? <div className="muted small">{new Date(r.last_seen).toLocaleString()}</div> : null}</td>
              <td>
                {r.orders || <span className="muted">0</span>}
                {r.outcomes.length ? <div className="small">{r.outcomes.map((o) => OUTCOME_LABEL[o] ?? o).join(", ")}</div> : null}
                {r.decisions.length ? <div className="muted small">{r.decisions.join(", ")}</div> : null}
              </td>
              <td><ResultCell r={r} /></td>
              <td><Coverage c={r.coverage} /></td>
              <td className="small">
                {new Date(r.created_at).toLocaleDateString()}
                <div className="muted">{r.created_by_kind === "uhoney" ? "by uHoney" : r.created_by.replace(/^user:/, "")}</div>
              </td>
              <td className="small">
                <span className={`check-pill ${r.status === "open" ? "match" : "unknown"}`}>{r.status}</span>
                {r.status === "open" && <div className="muted">until {new Date(r.expires_at).toLocaleDateString()}</div>}
              </td>
              <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: "nowrap" }}>
                {r.link && <button type="button" className="small" onClick={() => copy(r.link!)} title={r.link}>Copy link</button>}{" "}
                {source.close && r.site !== "honeypot" && r.status === "open" && <button type="button" className="small" onClick={() => void close(r.label)}>Close</button>}
              </td>
            </tr>
          ))}
          {data && runs.length === 0 && (
            <tr><td colSpan={showMerchant ? 11 : 10} className="muted">No test runs yet.</td></tr>
          )}
        </tbody>
      </table>
      </div>
      {next && (
        <div className="load-more">
          <button type="button" onClick={() => void load(next)} disabled={loadingMore}>{loadingMore ? "Loading…" : `Load more runs (showing ${runs.length})`}</button>
        </div>
      )}
    </div>
  );
}
