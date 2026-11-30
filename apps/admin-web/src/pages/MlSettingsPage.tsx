import { MlSettingsCard, MlTrainingPanel, useMlStatus, useShowMlPreference } from "../components/MlControls.js";

/** Agent detection → ML model settings (docs/ML.md): the model's switches, and this browser's display choice. */
export function MlSettingsPage() {
  const [show, setShow] = useShowMlPreference();
  const [status] = useMlStatus();
  return (
    <div>
      <div className="toolbar"><h1 style={{ marginRight: "auto" }}>ML model settings</h1></div>
      <p className="muted small" style={{ marginTop: 0 }}>
        The ML model runs next to the rules for comparison (shadow). It never changes a decision. Changes apply within 30 seconds and are logged.
      </p>
      <MlSettingsCard />
      <MlTrainingPanel t={status?.training ?? null} version={status?.active_version ?? status?.settings.version ?? null} />
      <div className="panel">
        <h2>Show ML data in this dashboard</h2>
        <p className="small muted" style={{ marginTop: 0 }}>
          Shows or hides the ML score columns, filters and panels on Traffic &amp; orders, visit pages and test runs, in this browser.
          It's the same as the "Show ML score" tick-box on those pages, and it only shows data while the model is scoring.
        </p>
        <label><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show ML data</label>
      </div>
    </div>
  );
}
