import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useMerchant } from "../pages/MerchantPortal.js";
import { readinessMerchant, type MerchantOverview, type RunDetail } from "./api.js";
import { BOUGHT_HELP, ConfirmButton, FOUND_HELP, InfoTip, LevelBadge, RunReport, useRowLink, RunStatus, ScoreNumber, deletedMessage, fmtBytes, fmtDate } from "./components.js";

/** Merchant portal → Agent readiness: scans of the merchant's own verified domains. */

export function MerchantReadinessPage() {
  const { me } = useMerchant();
  const rowLink = useRowLink();
  const [data, setData] = useState<MerchantOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [host, setHost] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => readinessMerchant.overview().then((d) => { setData(d); setHost((h) => h || d.verified_hosts[0] || ""); }).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  const canRequest = me?.user.role !== "analyst";
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try { await readinessMerchant.request(host, note || undefined); setNote(""); setMsg("Queued. We'll run it and the report will appear here."); load(); }
    catch (err) { setMsg(err instanceof Error ? err.message : String(err)); }
  };
  const limit = data?.plan?.limits.scan_requests_per_month;
  return (
    <div>
      <div className="toolbar"><h1 style={{ marginRight: "auto" }}>Agent readiness</h1></div>
      <p className="muted small" style={{ marginTop: 0 }}>
        Can AI shopping agents find your products, understand the offer and get to checkout? We send our own agent to your shop, the way a shopper's
        agent would, and list what stopped it, with the fix. Free during the beta.
      </p>
      {error && <div className="banner error">{error}</div>}
      {data && data.verified_hosts.length === 0 && (
        <div className="banner warn">Verify your shop's domain in <Link to="/m/settings">Settings</Link> first: reports show for verified domains only.</div>
      )}
      <div className="panel">
        <h2>Your sites</h2>
        <table>
          <thead><tr><th>Site</th><th>Score</th><th><InfoTip label="Bought" width={260}>{BOUGHT_HELP}</InfoTip></th><th><InfoTip label="Found" width={260}>{FOUND_HELP}</InfoTip></th><th>Agents get to</th><th>To fix</th><th>Last scan</th></tr></thead>
          <tbody>
            {data?.sites.map((s) => (
              <tr key={s.host} {...rowLink(`/m/readiness/${s.run_id}`)}>
                <td><Link to={`/m/readiness/${s.run_id}`}>{s.host}</Link> <RunStatus r={s} /></td>
                <td><ScoreNumber value={s.overall} size="1rem" /></td>
                <td><ScoreNumber value={s.bought} size="1rem" /></td>
                <td><ScoreNumber value={s.found} size="1rem" /></td>
                <td><LevelBadge level={s.web_level} /></td>
                <td>{s.findings}</td>
                <td className="small">{fmtDate(s.completed_at)}</td>
              </tr>
            ))}
            {data && data.sites.length === 0 && <tr><td colSpan={7} className="muted">No reports yet.{canRequest && data.verified_hosts.length > 0 ? " Request a scan below." : ""}</td></tr>}
          </tbody>
        </table>
      </div>
      {canRequest && data && data.verified_hosts.length > 0 && (
        <form className="panel" onSubmit={submit}>
          <h2>Request a scan</h2>
          <div style={{ display: "flex", gap: ".5rem", flexWrap: "wrap", alignItems: "center" }}>
            <select value={host} onChange={(e) => setHost(e.target.value)}>
              {data.verified_hosts.map((h) => <option key={h} value={h}>{h}</option>)}
            </select>
            <input placeholder="Anything we should know? (optional)" value={note} onChange={(e) => setNote(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
            <button type="submit">Request scan</button>
          </div>
          <p className="small muted">
            {typeof limit === "number" ? `${data.plan!.used_this_month} of ${limit} requests used this month (${data.plan!.name}). ` : ""}
            Our agent browses like a shopper and stops before payment. It never places a real order on your shop.
          </p>
          {msg && <p className="small">{msg}</p>}
        </form>
      )}
      {data && data.storage.images > 0 && (
        <div className="panel">
          <h2>Screenshots</h2>
          <p className="small" style={{ marginTop: 0 }}>
            {data.storage.images} screenshots from our scans · {fmtBytes(data.storage.bytes)}. Open a report to delete some, or delete them all here.
            The findings stay either way.
          </p>
          {canRequest && (
            <ConfirmButton
              label="Delete all screenshots"
              confirmLabel={`Delete all ${data.storage.images} screenshots for good?`}
              onConfirm={async () => {
                try { setMsg(deletedMessage(await readinessMerchant.deleteEvidence({ all: true }))); load(); }
                catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
              }}
            />
          )}
        </div>
      )}
      {data && data.requests.length > 0 && (
        <div className="panel">
          <h2>Requests</h2>
          <table>
            <thead><tr><th>Site</th><th>Status</th><th>When</th></tr></thead>
            <tbody>
              {data.requests.map((r) => (
                <tr key={r.request_id}><td>{r.host}</td><td>{r.run_id ? <Link to={`/m/readiness/${r.run_id}`}>{r.status}</Link> : r.status}</td><td className="small">{fmtDate(r.created_at)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function MerchantReadinessRunPage() {
  const { id = "" } = useParams();
  const { me } = useMerchant();
  const [data, setData] = useState<RunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => readinessMerchant.run(id).then(setData).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [id]);
  const onDeleteImages = me?.user.role === "analyst" ? undefined : async (scope: { evidence_ids: string[] } | "run") => {
    const r = await readinessMerchant.deleteEvidence(scope === "run" ? { run_id: id } : scope);
    load();
    return r;
  };
  return (
    <div>
      <div className="toolbar"><h1 style={{ marginRight: "auto" }}>{data?.run.host ?? "Report"}</h1><Link className="small" to="/m/readiness">All sites</Link></div>
      {error && <div className="banner error">{error}</div>}
      {data && <RunReport detail={data} evidenceUrl={readinessMerchant.evidenceUrl} onDeleteImages={onDeleteImages}
        buildFixPrompt={(findings, event) => readinessMerchant.fixPrompt(data.run.run_id, findings, event)} />}
    </div>
  );
}
