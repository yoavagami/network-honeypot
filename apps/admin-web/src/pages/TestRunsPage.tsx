import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api, ApiError, type AgentVisitsResponse, type LabRun } from "../api.js";
import { adminMerchants, type MerchantRow, type TestRun, type TestRunDetail, type TestRunsList } from "../merchantApi.js";
import { TestRunsPanel, type TestRunsSource } from "../components/TestRunsPanel.js";
import { TestRunDetailView } from "../components/TestRunDetail.js";
import { AgentBadge, ProbabilityBar } from "../components/AgentBadge.js";
import { fmtTime } from "../components/MerchantViews.js";

/**
 * Test runs: every labelled run, wherever it ran. Merchant sites (merchant-api, merchant_lab_runs)
 * and uHoney's own decoy shop (admin-api, lab_runs) are two stores with one meaning: a signed link
 * whose visits are ground truth for rules and training. This page shows both side by side.
 */
const HONEYPOT_HOST = "uhoney.shop";
const errText = (e: unknown) => (e instanceof ApiError ? e.message : String((e as Error)?.message ?? e));
const NAME_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
const randomName = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => NAME_ALPHABET[b % NAME_ALPHABET.length]).join("");

/** A honeypot lab run in the same shape as a merchant test run, so one table shows both. */
function fromHoneypot(r: LabRun): TestRun {
  const expired = new Date(r.expiresAt).getTime() <= Date.now();
  return {
    label: r.label, merchant_id: "", company: HONEYPOT_HOST, kind: r.kind, agent: r.agent, agent_mode: null, start_url: `https://${HONEYPOT_HOST}/`,
    scenario: r.scenario, notes: r.notes, created_by_kind: "uhoney", created_by: r.createdBy ?? "", created_at: r.createdAt, expires_at: r.expiresAt,
    closed_at: null, status: expired ? "expired" : "open", link: null, visits: r.visits, last_seen: r.lastSeen, detected_agents: r.detectedAgents ?? [],
    drivers: [], buckets: Object.keys(r.buckets ?? {}), proven: r.proven, max_probability: null, orders: 0, decisions: [], outcomes: [], amount: null,
    coverage: null, site: "honeypot",
  };
}

export function TestRunsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // "" every site, "uhoney" the decoy shop, "merchants" every merchant site, or one merchant id.
  const site = params.get("site") ?? "";
  const [merchants, setMerchants] = useState<Array<MerchantRow & { hosts: string[] }>>([]);
  useEffect(() => {
    adminMerchants.list("approved").then(async (r) => {
      const withHosts = await Promise.all(r.merchants.map(async (m) => {
        const d = await adminMerchants.get(m.merchant_id).catch(() => null);
        return { ...m, hosts: ((d?.domains ?? []) as Array<{ host: string }>).map((x) => x.host) };
      }));
      setMerchants(withHosts);
    }).catch(() => {});
  }, []);

  const source = useMemo<TestRunsSource>(() => {
    const merchantId = site && site !== "uhoney" && site !== "merchants" ? site : undefined;
    const wantHoneypot = site === "" || site === "uhoney";
    const wantMerchants = site !== "uhoney";
    const hostOwner = new Map(merchants.flatMap((m) => m.hosts.map((h) => [h, m.merchant_id] as const)));
    const merchantHosts = merchants.filter((m) => !merchantId || m.merchant_id === merchantId).flatMap((m) => m.hosts);
    return {
      list: async (before) => {
        const [m, h] = await Promise.all([
          wantMerchants ? adminMerchants.testRuns(merchantId, before) : Promise.resolve<TestRunsList>({ enabled: true, agents: [], runs: [], next_before: null }),
          // Honeypot runs are few: all of them come with the first page.
          wantHoneypot && !before ? api.labRuns().then((r) => r.data.map(fromHoneypot)).catch(() => [] as TestRun[]) : Promise.resolve([] as TestRun[]),
        ]);
        const runs = [...m.runs.map((r) => ({ ...r, site: "merchant" as const })), ...h].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
        return { ...m, runs };
      },
      create: async (input) => {
        const host = new URL(input.start_url).hostname;
        if (host === HONEYPOT_HOST) {
          const label = `${input.kind === "human" ? "manual" : (input.agent ?? "agent").replace(/_/g, "-")}-${randomName()}`;
          const res = await api.createLabRun({ label, kind: input.kind, agent: input.agent, scenario: input.scenario, ttlDays: input.ttl_days });
          const run = fromHoneypot({ label: res.label, kind: res.kind, agent: input.agent ?? null, scenario: input.scenario ?? null, notes: null, createdAt: new Date().toISOString(), expiresAt: res.expiresAt, createdBy: null, visits: 0, lastSeen: null, buckets: {}, proven: 0, detectedAgents: [] });
          return { run, link: res.url ?? `https://${HONEYPOT_HOST}/${res.query}` };
        }
        const owner = hostOwner.get(host);
        if (!owner) throw new Error(`${host} isn't a domain of an approved merchant.`);
        return adminMerchants.createTestRun(owner, input);
      },
      close: (label) => adminMerchants.closeTestRun(label),
      hosts: [...(wantHoneypot ? [HONEYPOT_HOST] : []), ...(wantMerchants ? merchantHosts : [])],
    };
  }, [site, merchants]);

  const setSite = (v: string) => { const p = new URLSearchParams(params); if (v) p.set("site", v); else p.delete("site"); setParams(p); };
  return (
    <div>
      <div className="toolbar"><h1 style={{ marginRight: "auto" }}>Test runs</h1></div>
      <p className="muted" style={{ marginTop: "-.5rem" }}>
        Labelled runs of AI agents and people, on merchant sites and on uHoney's own shop. Their visits are the ground truth for scoring rules and the{" "}
        <Link to="/training-data">training data</Link>. Merchants see only the runs they created themselves.
      </p>
      <TestRunsPanel source={source} showMerchant hideTitle onPick={(label) => label && navigate(`/test-runs/${encodeURIComponent(label)}`)}
        toolbar={
          <div className="toolbar" style={{ marginBottom: ".5rem" }}>
            <select value={site} onChange={(e) => setSite(e.target.value)} aria-label="Site">
              <option value="">All sites</option>
              <option value="merchants">All merchant sites</option>
              <option value="uhoney">{HONEYPOT_HOST} (uHoney's shop)</option>
              {merchants.map((m) => <option key={m.merchant_id} value={m.merchant_id}>{m.company}</option>)}
            </select>
          </div>
        } />
    </div>
  );
}

export function TestRunPage() {
  const { label = "" } = useParams();
  const isMerchant = label.startsWith("m.");
  return (
    <div>
      <div className="toolbar"><h1 style={{ marginRight: "auto" }}>Test run <span className="mono" style={{ fontSize: "1rem" }}>{isMerchant ? label.split(".").slice(2).join(".") : label}</span></h1><Link to="/test-runs">← Test runs</Link></div>
      {isMerchant ? <MerchantRun label={label} /> : <HoneypotRun label={label} />}
    </div>
  );
}

function MerchantRun({ label }: { label: string }) {
  const [d, setD] = useState<TestRunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { adminMerchants.testRun(label).then(setD).catch((e) => setError(errText(e))); }, [label]);
  if (error) return <div className="banner warn">{error}</div>;
  if (!d) return <p className="muted">Loading…</p>;
  return <TestRunDetailView d={d} visitBase="/merchant-traffic" full />;
}

/** A run on uHoney's own shop: scored by the honeypot's agent scorer (Honeypot → Agent visits). */
function HoneypotRun({ label }: { label: string }) {
  const navigate = useNavigate();
  const [run, setRun] = useState<LabRun | null | undefined>(undefined);
  const [visits, setVisits] = useState<AgentVisitsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.labRuns().then((r) => setRun(r.data.find((x) => x.label === label) ?? null)).catch((e) => setError(errText(e)));
    api.agentVisits({ lab: label, range: "30d" }).then(setVisits).catch((e) => setError(errText(e)));
  }, [label]);
  if (error) return <div className="banner warn">{error}</div>;
  if (run === undefined) return <p className="muted">Loading…</p>;
  if (run === null) return <div className="banner warn">No run with this label.</div>;
  return (
    <>
      <div className="panel">
        <h2>What was asked</h2>
        <dl className="kv">
          <dt>Site</dt><dd>{HONEYPOT_HOST} <span className="muted small">(uHoney's shop)</span></dd>
          <dt>Type</dt><dd>{run.kind === "human" ? "Manual run (a person)" : run.agent ?? "agent"}</dd>
          {run.scenario && <><dt>Scenario</dt><dd>{run.scenario}</dd></>}
          <dt>Created</dt><dd>{fmtTime(run.createdAt)}{run.createdBy ? <span className="muted"> · {run.createdBy}</span> : null}</dd>
          <dt>Expires</dt><dd>{fmtTime(run.expiresAt)}</dd>
          <dt>Detected as</dt><dd>{run.detectedAgents?.length ? run.detectedAgents.join(", ") : "—"}</dd>
        </dl>
      </div>
      <h2>How uHoney scored it</h2>
      <div className="panel">
        {!visits ? <p className="muted">Loading…</p> : visits.data.length === 0 ? <p className="muted">No visits in the last 30 days.</p> : (
          <table>
            <thead><tr><th>Last seen</th><th>Recommendation</th><th>P(AI agent)</th><th>Agent</th><th>Requests</th><th>Network</th></tr></thead>
            <tbody>
              {visits.data.map((v) => (
                <tr key={v.id} className="row-link" onClick={() => navigate(`/honeypot/agents/${encodeURIComponent(v.id)}`)}>
                  <td>{fmtTime(v.lastAt)}</td><td><AgentBadge bucket={v.score.bucket} /></td><td><ProbabilityBar p={v.score.probability} /></td>
                  <td className="mono">{v.score.agent ?? "—"}</td><td>{v.requestCount}</td><td>{v.network ?? "—"}{v.country ? ` · ${v.country}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
