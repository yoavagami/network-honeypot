import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useAuth } from "../hooks/useAuth.js";
import { DELETE_ALL_PHRASE, readinessAdmin, type Agent, type StorageSummary, type EvidenceSettings, type Plan, type ResolutionInfo, type RunDetail, type RunRow, type RunnerToken, type ScanRequest } from "./api.js";
import { ConfirmButton, LevelBadge, ProtocolLabel, RunReport, RunStatus, ScoreNumber, deletedMessage, fmtBytes, fmtDate } from "./components.js";

/** Admin → Agent detection → Agent readiness (docs/agent-readiness/product-discovery.md §0). */

function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []): [T | null, string | null, () => void] {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setError(null);
    load().then((d) => alive && setData(d)).catch((e) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return [data, error, () => setTick((t) => t + 1)];
}

function Tabs() {
  return (
    <div className="pill-row" style={{ marginBottom: "1rem" }}>
      <Link className="badge info" to="/readiness">Sites</Link>
      <Link className="badge info" to="/readiness/runs">All runs</Link>
      <Link className="badge info" to="/readiness/requests">Scan requests</Link>
      <Link className="badge info" to="/readiness/settings">Settings</Link>
    </div>
  );
}

export function ReadinessSitesPage() {
  const [data, error] = useLoad(() => readinessAdmin.sites());
  return (
    <div>
      <div className="toolbar"><h1 style={{ marginRight: "auto" }}>Agent readiness</h1></div>
      <p className="muted small" style={{ marginTop: 0 }}>
        How well AI shopping agents can find, understand and buy from a site. Scans run from Claude Code over the SSH tunnel and land here;
        a site whose host matches a merchant's verified domain also shows in that merchant's dashboard. Free during the beta.
      </p>
      <Tabs />
      {error && <div className="banner error">{error}</div>}
      <div className="panel">
        <table>
          <thead><tr><th>Site</th><th>Score</th><th>Web door</th><th title="Agent checkout protocol (UCP / ACP): a direct machine path to buy. Hover a value for what it means.">Agent checkout protocol</th><th>Critical</th><th>Merchant</th><th>Last scan</th><th>Runs</th></tr></thead>
          <tbody>
            {data?.sites.map((s) => (
              <tr key={s.host}>
                <td><Link to={`/readiness/runs/${s.run_id}`}>{s.host}</Link> <RunStatus r={s} /></td>
                <td><ScoreNumber value={s.overall} size="1rem" /></td>
                <td><LevelBadge level={s.web_level} /></td>
                <td><ProtocolLabel level={s.protocol_level} /></td>
                <td>{s.critical ? <span style={{ color: "var(--critical)" }}>{s.critical}</span> : 0}</td>
                <td>{s.merchant_id ? <code className="small">{s.merchant_id}</code> : <span className="muted">–</span>}</td>
                <td className="small">{fmtDate(s.completed_at)}</td>
                <td><Link to={`/readiness/runs?host=${encodeURIComponent(s.host)}`}>{s.runs}</Link></td>
              </tr>
            ))}
            {data && data.sites.length === 0 && <tr><td colSpan={8} className="muted">No scans yet. Run one from Claude Code (docs/agent-readiness/RUNNER.md).</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RunsTable({ runs }: { runs: RunRow[] }) {
  return (
    <table>
      <thead><tr><th>Site</th><th>Score</th><th>Web door</th><th>Agent</th><th>Runner</th><th>Findings</th><th>When</th></tr></thead>
      <tbody>
        {runs.map((r) => (
          <tr key={r.run_id}>
            <td><Link to={`/readiness/runs/${r.run_id}`}>{r.host}</Link> <RunStatus r={r} /></td>
            <td><ScoreNumber value={r.overall} size="1rem" /></td>
            <td><LevelBadge level={r.web_level} /></td>
            <td className="small">{r.agent_id}</td>
            <td className="small">{r.runner_kind}{r.operator ? ` · ${r.operator}` : ""}</td>
            <td>{r.findings}</td>
            <td className="small">{fmtDate(r.completed_at ?? r.created_at)}</td>
          </tr>
        ))}
        {runs.length === 0 && <tr><td colSpan={7} className="muted">No runs.</td></tr>}
      </tbody>
    </table>
  );
}

export function ReadinessRunsPage() {
  const [params] = useSearchParams();
  const host = params.get("host") ?? undefined;
  const [data, error] = useLoad(() => readinessAdmin.runs({ host }), [host]);
  return (
    <div>
      <div className="toolbar"><h1 style={{ marginRight: "auto" }}>Agent readiness · runs{host ? ` · ${host}` : ""}</h1></div>
      <Tabs />
      {error && <div className="banner error">{error}</div>}
      <div className="panel">{data && <RunsTable runs={data.runs} />}</div>
    </div>
  );
}

export function ReadinessRunPage() {
  const { id = "" } = useParams();
  const [data, error, reload] = useLoad<RunDetail>(() => readinessAdmin.run(id), [id]);
  const onDeleteImages = async (scope: { evidence_ids: string[] } | "run") => {
    const r = await readinessAdmin.deleteEvidence(scope === "run" ? { run_id: id } : scope);
    reload();
    return r;
  };
  return (
    <div>
      <div className="toolbar">
        <h1 style={{ marginRight: "auto" }}>{data?.run.host ?? "Run"}</h1>
        {data && <Link className="small" to={`/readiness/runs?host=${encodeURIComponent(data.run.host)}`}>All runs for this site</Link>}
      </div>
      <Tabs />
      {error && <div className="banner error">{error}</div>}
      {data && <RunReport detail={data} evidenceUrl={readinessAdmin.evidenceUrl} admin onDeleteImages={onDeleteImages} />}
    </div>
  );
}

export function ReadinessRequestsPage() {
  const [data, error, reload] = useLoad(() => readinessAdmin.requests());
  const [host, setHost] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try { await readinessAdmin.createRequest(host.trim().toLowerCase(), note || undefined); setHost(""); setNote(""); reload(); }
    catch (err) { setMsg(err instanceof Error ? err.message : String(err)); }
  };
  const cancel = async (r: ScanRequest) => { await readinessAdmin.cancelRequest(r.request_id).catch(() => {}); reload(); };
  return (
    <div>
      <div className="toolbar"><h1 style={{ marginRight: "auto" }}>Agent readiness · scan requests</h1></div>
      <Tabs />
      <p className="muted small" style={{ marginTop: 0 }}>
        Merchants (and admins) queue scans here. Nothing scans automatically yet: ask Claude Code to run the queue ("readiness requests").
      </p>
      {error && <div className="banner error">{error}</div>}
      <form className="panel" onSubmit={submit} style={{ display: "flex", gap: ".5rem", flexWrap: "wrap", alignItems: "center" }}>
        <input placeholder="www.example.com" value={host} onChange={(e) => setHost(e.target.value)} required />
        <input placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
        <button type="submit">Queue a scan</button>
        {msg && <span className="small" style={{ color: "var(--critical)" }}>{msg}</span>}
      </form>
      <div className="panel">
        <table>
          <thead><tr><th>Site</th><th>Status</th><th>Requested by</th><th>Depth</th><th>Note</th><th>When</th><th /></tr></thead>
          <tbody>
            {data?.requests.map((r) => (
              <tr key={r.request_id}>
                <td>{r.host}</td>
                <td>{r.run_id ? <Link to={`/readiness/runs/${r.run_id}`}>{r.status}</Link> : r.status}</td>
                <td className="small">{r.requested_by}</td>
                <td className="small">{r.depth}</td>
                <td className="small">{r.note}</td>
                <td className="small">{fmtDate(r.created_at)}</td>
                <td>{(r.status === "queued" || r.status === "running") && <button type="button" className="small" onClick={() => cancel(r)}>Cancel</button>}</td>
              </tr>
            ))}
            {data && data.requests.length === 0 && <tr><td colSpan={7} className="muted">No requests.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const RESOLUTION_LABEL: Record<string, string> = { low: "Low", standard: "Standard (default)", high: "High" };

function EvidenceSettingsPanel({ superadmin }: { superadmin: boolean }) {
  const [data, error] = useLoad(() => readinessAdmin.settings());
  const [s, setS] = useState<EvidenceSettings | null>(null);
  const [res, setRes] = useState<Record<string, ResolutionInfo>>({});
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => { if (data) { setS(data.settings); setRes(data.resolutions); } }, [data]);
  if (error) return <div className="banner error">{error}</div>;
  if (!s) return null;
  const save = async (next: EvidenceSettings) => {
    setS(next);
    setSaved(null);
    try {
      const r = await readinessAdmin.saveSettings({ enabled: next.enabled, resolution: next.resolution, failures_only: next.failures_only });
      setS(r.settings);
      setSaved("Saved. New runs use it.");
    } catch (e) { setSaved(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <div className="panel">
      <h2>Screenshot evidence</h2>
      <p className="small muted" style={{ marginTop: 0 }}>
        Screenshots make findings checkable, but cost storage. The server enforces this on every upload: images wider than the cap or over the
        byte limit are refused, at most 80 per run. Text evidence (DOM snippets) is always kept. Stored in {data?.store === "s3" ? "S3" : "Postgres"}.
        {!superadmin && " Only a superadmin can change it."}
      </p>
      <label style={{ display: "block", marginBottom: ".5rem" }}>
        <input type="checkbox" disabled={!superadmin} checked={s.enabled} onChange={(e) => save({ ...s, enabled: e.target.checked })} /> Capture screenshots
      </label>
      <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap", marginBottom: ".5rem", opacity: s.enabled ? 1 : 0.5 }}>
        {(["low", "standard", "high"] as const).map((r) => (
          <label key={r} className="small">
            <input type="radio" name="res" disabled={!superadmin || !s.enabled} checked={s.resolution === r} onChange={() => save({ ...s, resolution: r })} />{" "}
            {RESOLUTION_LABEL[r]}{res[r] ? ` · ≤${res[r]!.max_width}px, JPEG q${res[r]!.quality}` : ""}
          </label>
        ))}
      </div>
      <label className="small" style={{ display: "block", opacity: s.enabled ? 1 : 0.5 }}>
        <input type="checkbox" disabled={!superadmin || !s.enabled} checked={s.failures_only} onChange={(e) => save({ ...s, failures_only: e.target.checked })} /> Only for failed checks and blocked journeys
      </label>
      <p className="small muted">{saved ?? (s.updated_by ? `Last changed by ${s.updated_by}, ${fmtDate(s.updated_at)}.` : "")}</p>
    </div>
  );
}

/** Screenshot storage: what it costs per site, and deletion. "Delete all" is superadmin only (cost reduction). */
function StoragePanel({ superadmin }: { superadmin: boolean }) {
  const [data, error, reload] = useLoad<StorageSummary>(() => readinessAdmin.storage());
  const [msg, setMsg] = useState<string | null>(null);
  const [phrase, setPhrase] = useState("");
  const run = async (scope: Parameters<typeof readinessAdmin.deleteEvidence>[0]) => {
    setMsg(null);
    try { setMsg(deletedMessage(await readinessAdmin.deleteEvidence(scope))); setPhrase(""); reload(); }
    catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <div className="panel">
      <h2>Screenshot storage</h2>
      {error && <div className="banner error">{error}</div>}
      {data && data.store === "none" && (
        <div className="banner warn">No S3 bucket is configured, so runners are told screenshots are off. Set READINESS_EVIDENCE_BUCKET (or DATASET_BUCKET) for merchant-api.</div>
      )}
      {data && (
        <p className="small" style={{ marginTop: 0 }}>
          {data.total.images} screenshots · {fmtBytes(data.total.bytes)}{data.store === "s3" ? " in S3" : ""}. Deleting removes them from storage for good; the findings stay.
        </p>
      )}
      {msg && <p className="small">{msg}</p>}
      {data && data.sites.length > 0 && (
        <table>
          <thead><tr><th>Site</th><th>Screenshots</th><th>Size</th><th>Runs</th><th /></tr></thead>
          <tbody>
            {data.sites.map((s) => (
              <tr key={s.host}>
                <td>{s.host}</td><td>{s.images}</td><td>{fmtBytes(s.bytes)}</td><td>{s.runs}</td>
                <td><ConfirmButton label="Delete" confirmLabel={`Delete all ${s.images} screenshots of ${s.host}?`} onConfirm={() => run({ host: s.host })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {superadmin && data && data.total.images > 0 && (
        <div style={{ marginTop: "1rem", paddingTop: ".75rem", borderTop: "1px solid var(--border)" }}>
          <strong>Delete every screenshot</strong>
          <p className="small muted" style={{ margin: ".25rem 0 .5rem" }}>
            For cost reduction: removes all {data.total.images} screenshots ({fmtBytes(data.total.bytes)}) of every site and merchant, for good. Type <code>{DELETE_ALL_PHRASE}</code> to confirm.
          </p>
          <div style={{ display: "flex", gap: ".5rem" }}>
            <input value={phrase} onChange={(e) => setPhrase(e.target.value)} placeholder={DELETE_ALL_PHRASE} style={{ flex: 1 }} />
            <button type="button" disabled={phrase !== DELETE_ALL_PHRASE} onClick={() => run({ all: true, confirm: phrase })}>Delete all screenshots</button>
          </div>
        </div>
      )}
    </div>
  );
}

function RunnerTokensPanel() {
  const [data, error, reload] = useLoad(() => readinessAdmin.tokens());
  const [name, setName] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  const create = async (e: FormEvent) => {
    e.preventDefault();
    const r = await readinessAdmin.createToken(name.trim());
    setCreated(r.value);
    setName("");
    reload();
  };
  const revoke = async (t: RunnerToken) => { await readinessAdmin.revokeToken(t.token_id); reload(); };
  return (
    <div className="panel">
      <h2>Runner tokens</h2>
      <p className="small muted" style={{ marginTop: 0 }}>
        A runner (Claude Code on a laptop) pushes results with one of these, through the SSH tunnel. Put it in ~/.config/uhoney/readiness.env as READINESS_RUNNER_TOKEN.
      </p>
      {error && <div className="banner error">{error}</div>}
      {created && (
        <div className="banner ok">
          Copy it now, it won't be shown again: <code style={{ userSelect: "all" }}>{created}</code>{" "}
          <button type="button" className="small" onClick={() => setCreated(null)}>Done</button>
        </div>
      )}
      <form onSubmit={create} style={{ display: "flex", gap: ".5rem", marginBottom: ".75rem" }}>
        <input placeholder="Name, e.g. claude-code on my Mac" value={name} onChange={(e) => setName(e.target.value)} required style={{ flex: 1 }} />
        <button type="submit">Create token</button>
      </form>
      <table>
        <thead><tr><th>Name</th><th>Token</th><th>Created</th><th>Last used</th><th /></tr></thead>
        <tbody>
          {data?.tokens.map((t) => (
            <tr key={t.token_id} style={{ opacity: t.revoked_at ? 0.5 : 1 }}>
              <td>{t.name}</td>
              <td><code className="small">{t.display}</code></td>
              <td className="small">{fmtDate(t.created_at)} · {t.created_by}</td>
              <td className="small">{fmtDate(t.last_used_at)}</td>
              <td>{t.revoked_at ? <span className="muted small">revoked</span> : <button type="button" className="small" onClick={() => revoke(t)}>Revoke</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AgentsPanel() {
  const [data] = useLoad<{ agents: Agent[]; plans: Plan[] }>(() => readinessAdmin.agents());
  if (!data) return null;
  return (
    <div className="panel">
      <h2>Agents and plans</h2>
      <table>
        <thead><tr><th>Agent</th><th>Runs</th><th>Status</th><th>Note</th></tr></thead>
        <tbody>
          {data.agents.map((a) => (
            <tr key={a.agent_id}><td>{a.name} <code className="small">{a.agent_id}</code></td><td className="small">{a.execution}</td><td><span className={`badge ${a.status === "active" ? "low" : "info"}`}>{a.status}</span></td><td className="small muted">{a.note}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="small muted">
        Plans: {data.plans.map((p) => `${p.name}${p.is_default ? " (default)" : ""}: ${Object.entries(p.limits).map(([k, v]) => `${k.replace(/_/g, " ")} ${Array.isArray(v) ? v.join(", ") : String(v)}`).join("; ")}`).join(" · ")}.
        Paid plans come later; limits are already checked by the server.
      </p>
    </div>
  );
}

export function ReadinessSettingsPage() {
  const { role } = useAuth();
  const superadmin = role === "superadmin";
  return (
    <div>
      <div className="toolbar"><h1 style={{ marginRight: "auto" }}>Agent readiness · settings</h1></div>
      <Tabs />
      <EvidenceSettingsPanel superadmin={superadmin} />
      <StoragePanel superadmin={superadmin} />
      {superadmin && <RunnerTokensPanel />}
      <AgentsPanel />
    </div>
  );
}
