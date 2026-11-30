import { Fragment, useEffect, useState } from "react";
import { API_BASE, request } from "../api.js";
import { MlSettingsCard } from "../components/MlControls.js";

/** Training dataset snapshots (infrastructure/dataset/README.md): list, inspect and download. */
interface Snapshot {
  date: string; files: Array<{ name: string; bytes: number }>; generatedAt: string | null; codeVersion: string | null; featureVersions: string[];
  rows: Record<string, number> | null; labelledVisits: number | null; labelBalance: Record<string, number>; labelAgents: Record<string, number>;
}
interface Datasets { bucket: string | null; s3Prefix: string | null; snapshots: Snapshot[] }

const FILE_NOTES: Record<string, string> = {
  "visits.parquet": "one row per visit: labels + f_* features (LightGBM)",
  "runs.parquet": "one row per labelled run: task, result, transcript, log",
  "pages.parquet": "one row per page: behaviour counters, clicks, key timing",
  "events.parquet": "raw page-script reports (JSON)",
  "manifest.json": "versions, counts, label balance, columns",
  "README.md": "what every file and column means",
};
const size = (b: number) => (b >= 1 << 20 ? `${(b / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const fmt = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => `${v} ${k}`).join(", ") || "—";

export function TrainingDataPage() {
  const [data, setData] = useState<Datasets | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    request<Datasets>("/api/datasets").then((d) => { setData(d); setOpen(d.snapshots[0]?.date ?? null); }).catch((e) => setError(String(e.message ?? e)));
  }, []);

  // Fetch with the session cookie, then hand the browser a file to save.
  const download = async (date: string, file: string) => {
    setBusy(`${date}/${file}`); setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/datasets/${date}/${file}`, { credentials: "include" });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url; a.download = `uhoney-${date}-${file}`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e: any) {
      setError(`Download failed: ${e.message ?? e}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <div className="toolbar"><h1 style={{ marginRight: "auto" }}>Training data</h1></div>
      <MlSettingsCard />
      <p className="muted small" style={{ marginTop: 0 }}>
        Nightly snapshots (03:30 UTC) of every labelled test run and the honeypot's traffic, as Parquet. Train on <span className="mono">visits.parquet</span>:
        features are the <span className="mono">f_*</span> columns, the target is <span className="mono">label_kind</span>; split by run (<span className="mono">lab_label</span>).
        {data?.s3Prefix && <> Also in S3: <span className="mono" style={{ userSelect: "all" }}>{data.s3Prefix}</span> (each date, and <span className="mono">latest/</span>).</>}
        {" "}Every download is logged.
      </p>
      {error && <div className="banner error">{error}</div>}
      {!data ? !error && <p className="muted">Loading…</p> : data.snapshots.length === 0 ? (
        <div className="panel"><p className="muted">No snapshots yet. The first export runs at 03:30 UTC, or run <span className="mono">infrastructure/dataset/export-cron.sh</span> on the server.</p></div>
      ) : (
        <div className="panel">
          <table>
            <thead><tr><th>Snapshot</th><th>Visits</th><th>Labelled</th><th>Agent / human</th><th>Agents</th><th>Runs</th><th>Features</th><th></th></tr></thead>
            <tbody>
              {data.snapshots.map((s, i) => (
                <Fragment key={s.date}>
                  <tr key={s.date} onClick={() => setOpen(open === s.date ? null : s.date)} className={open === s.date ? "selected" : ""}>
                    <td className="mono">{s.date}{i === 0 && <span className="check-pill match" style={{ marginLeft: 6 }}>latest</span>}</td>
                    <td>{s.rows?.visits ?? "—"}</td>
                    <td>{s.labelledVisits ?? "—"}</td>
                    <td className="small">{fmt(s.labelBalance)}</td>
                    <td className="small">{fmt(s.labelAgents)}</td>
                    <td>{s.rows?.runs ?? "—"}</td>
                    <td className="mono small">{s.featureVersions.join(", ") || "—"}</td>
                    <td className="small">{open === s.date ? "▾" : "▸"} {s.files.length} files</td>
                  </tr>
                  {open === s.date && (
                    <tr key={`${s.date}-files`}>
                      <td colSpan={8} style={{ cursor: "default" }} onClick={(e) => e.stopPropagation()}>
                        <table>
                          <tbody>
                            {s.files.map((f) => (
                              <tr key={f.name} style={{ cursor: "default" }}>
                                <td className="mono">{f.name}</td>
                                <td className="muted small">{FILE_NOTES[f.name] ?? ""}</td>
                                <td className="small">{size(f.bytes)}</td>
                                <td style={{ textAlign: "right" }}>
                                  <button type="button" className="small" disabled={busy !== null} onClick={() => void download(s.date, f.name)}>
                                    {busy === `${s.date}/${f.name}` ? "Downloading…" : "Download"}
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {s.codeVersion && <p className="muted small">Made by code <span className="mono">{s.codeVersion.slice(0, 12)}</span>{s.generatedAt ? ` at ${new Date(s.generatedAt).toLocaleString()}` : ""}.</p>}
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
