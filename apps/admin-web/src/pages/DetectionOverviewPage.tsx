import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { adminMerchants, type MerchantRow, type Mode, type Overview, type TestRun } from "../merchantApi.js";
import { ApiError } from "../api.js";
import { siteAlertsSeenAt } from "../components/SiteAlertBadge.js";
import { StatCard } from "../components/StatCard.js";
import { fmtTime, ModeToggle, OverviewPanels } from "../components/MerchantViews.js";

const errText = (e: unknown) => (e instanceof ApiError ? e.message : "Request failed");

/**
 * Landing page of the console: the merchant-facing agent-detection product.
 * Built only from endpoints the Merchants and Traffic & orders pages already use.
 */
export function DetectionOverviewPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // Same default as Traffic & orders: merchants integrate with test keys first.
  const mode = (params.get("mode") as Mode) ?? "test";
  const [merchants, setMerchants] = useState<MerchantRow[] | null>(null);
  const [alerts, setAlerts] = useState<{ new_count: number; last_at: string | null } | null>(null);
  const [runs, setRuns] = useState<TestRun[] | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminMerchants.list().then((r) => setMerchants(r.merchants)).catch((e) => setError(errText(e)));
    // Count only: opening this page must not mark the alerts as seen (the Merchants page does that).
    adminMerchants.siteAlertCount(siteAlertsSeenAt() ?? undefined).then(setAlerts).catch(() => setAlerts(null));
    adminMerchants.testRuns().then((r) => setRuns(r.runs)).catch(() => setRuns([]));
  }, []);
  useEffect(() => {
    setOverview(null);
    adminMerchants.overview({ mode }).then(setOverview).catch((e) => setError(errText(e)));
  }, [mode]);

  const pending = merchants?.filter((m) => m.status === "pending") ?? [];
  const approved = merchants?.filter((m) => m.status === "approved") ?? [];
  const openRuns = runs?.filter((r) => r.status === "open") ?? [];
  const setMode = (m: Mode) => { const p = new URLSearchParams(params); p.set("mode", m); setParams(p); };

  return (
    <div>
      <div className="toolbar">
        <h1 style={{ marginRight: "auto" }}>Agent detection overview</h1>
        <ModeToggle mode={mode} onChange={setMode} />
      </div>
      {error && <div className="banner warn">{error}</div>}

      <div className="panel">
        <h2>Needs attention</h2>
        {!merchants ? <p className="muted">Loading…</p> : (
          <div className="attention">
            <div className="item">
              {pending.length > 0
                ? <><span className="badge medium">{pending.length}</span> <Link to="/merchants">Access request{pending.length > 1 ? "s" : ""} waiting for approval</Link>
                    <span className="muted small">{pending.map((m) => m.company).join(", ")}</span></>
                : <span className="muted">No access requests waiting.</span>}
            </div>
            <div className="item">
              {alerts && alerts.new_count > 0
                ? <><span className="badge critical">{alerts.new_count}</span> <Link to="/merchants#site-alerts">New site alert{alerts.new_count > 1 ? "s" : ""}</Link>
                    <span className="muted small">latest {fmtTime(alerts.last_at)}</span></>
                : <span className="muted">No new site alerts.</span>}
            </div>
            <div className="item">
              {openRuns.length > 0
                ? <><span className="badge low">{openRuns.length}</span> <Link to="/test-runs">Open test run{openRuns.length > 1 ? "s" : ""}</Link>
                    <span className="muted small">{openRuns.slice(0, 4).map((r) => `${r.company}: ${r.agent ?? r.kind}`).join(" · ")}{openRuns.length > 4 ? " …" : ""}</span></>
                : <span className="muted">No open test runs.</span>}
            </div>
          </div>
        )}
      </div>

      <div className="stat-grid">
        <StatCard label="Approved merchants" value={merchants ? approved.length : "…"} onClick={() => navigate("/merchants")} />
        <StatCard label="Pending requests" value={merchants ? pending.length : "…"} onClick={() => navigate("/merchants")} />
        <StatCard label="Merchants with data (7 days)" value={merchants ? approved.filter((m) => m.visits_7d > 0).length : "…"} onClick={() => navigate("/merchant-traffic")} />
      </div>

      <h2 style={{ marginTop: "1.5rem" }}>{mode === "live" ? "Live" : "Test"} traffic, all merchants</h2>
      {!overview ? !error && <p className="muted">Loading…</p> : <OverviewPanels data={overview} />}

      <p className="small">
        <Link to={`/merchant-traffic?mode=${mode}`}>Visits and orders →</Link>{" · "}
        <Link to="/test-runs">Test runs →</Link>{" · "}
        <Link to="/agents">Agent scoring lab →</Link>{" · "}
        <Link to="/training-data">Training data →</Link>
      </p>
    </div>
  );
}
