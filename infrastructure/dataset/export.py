"""Nightly training-dataset export (docs/DATASET.md).

Reads the honeypot and merchant databases and writes one dated snapshot of Parquet files:

  runs.parquet     one row per labelled run (honeypot lab runs + merchant test runs) with the
                   Manager's reported result (where the agent ran, interventions, verified order,
                   transcript, log)
  visits.parquet   one row per scored visit: identifiers, labels joined from the run, the live
                   scorer's outputs (for comparison only), and the feature vector as f_* columns.
                   Ready for LightGBM. Merchant visits: test-run sessions only. Honeypot visits: all.
  pages.parquet    one row per page: the latest behaviour report, counters flattened
  events.parquet   raw page-script reports (fp / behavior / probe / page / event / assess), data as JSON text
  manifest.json    versions, row counts, label balance, columns

Destination: s3://$DATASET_BUCKET/datasets/<YYYY-MM-DD>/ when DATASET_BUCKET is set and AWS
credentials are available (the server's instance role); always also /out/<YYYY-MM-DD>/ (the
host's ~/datasets). Never exports raw IPs, emails or keys.
"""

import datetime as dt
import json
import os
import sys

import pandas as pd
import psycopg

OUT = "/out"
TODAY = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")


def conn(db: str):
    return psycopg.connect(host=os.environ.get("PGHOST", "localhost"), port=5432, dbname=db,
                           user=os.environ["POSTGRES_SUPERUSER"], password=os.environ["POSTGRES_SUPERUSER_PASSWORD"])


def q(c, sql: str) -> pd.DataFrame:
    with c.cursor() as cur:
        cur.execute(sql)
        cols = [d.name for d in cur.description]
        return pd.DataFrame(cur.fetchall(), columns=cols)


def as_json_text(df: pd.DataFrame, cols):
    for col in cols:
        if col in df:
            df[col] = df[col].map(lambda x: None if x is None else json.dumps(x, separators=(",", ":"), default=str))
    return df


def expand_pay_features(df: pd.DataFrame) -> pd.DataFrame:
    """features_at_pay → pay_f_* columns (numeric; null = not measured or no Pay)."""
    pay = pd.json_normalize(df["pay_features"].map(lambda x: x or {}).tolist()).add_prefix("pay_f_")
    pay.index = df.index
    return pd.concat([df.drop(columns=["pay_features"]), pay], axis=1)


def expand_features(df: pd.DataFrame) -> pd.DataFrame:
    feats = pd.json_normalize(df["features"].map(lambda x: x or {}).tolist()).add_prefix("f_")
    feats.index = df.index
    return pd.concat([df.drop(columns=["features"]), feats], axis=1)


def main():
    hp_db = os.environ.get("POSTGRES_DB", "honeypot")
    hp, mc = conn(hp_db), conn("merchant")

    # ------------------------------------------------------------------ runs (labels)
    m_runs = q(mc, """
      SELECT 'merchant' AS source, r.label, r.merchant_id, m.company, r.kind, r.agent, r.agent_mode, r.scenario, r.notes,
             r.start_url, r.created_by_kind, r.created_by, r.created_at, r.expires_at, r.closed_at,
             res.agent_location, res.browser, res.flow, res.outcome, res.interventions, res.verdict, res.order_id,
             res.payment_ref, res.amount_cents, res.prompt, res.transcript, res.run_log, res.details, res.reported_at
      FROM merchant_lab_runs r JOIN merchants m USING (merchant_id)
      LEFT JOIN merchant_lab_run_results res ON res.label = r.label""")
    h_runs = q(hp, """
      SELECT 'honeypot' AS source, l.label, NULL AS merchant_id, NULL AS company, l.kind, l.agent, NULL AS agent_mode, l.scenario, l.notes,
             NULL AS start_url, 'uhoney' AS created_by_kind, u.username AS created_by, l.created_at, l.expires_at, NULL::timestamptz AS closed_at
      FROM lab_runs l LEFT JOIN admin_users u ON u.admin_user_id = l.created_by""")
    runs = pd.concat([m_runs, h_runs], ignore_index=True)
    runs = as_json_text(runs, ["details"])

    # ------------------------------------------------------------------ visits (features + labels)
    m_vis = q(mc, """
      WITH lab_sessions AS (SELECT DISTINCT merchant_id, session_id FROM merchant_events WHERE lab_verified)
      SELECT 'merchant' AS source, v.visit_id, v.merchant_id, v.session_id::text, v.livemode, v.first_at, v.last_at, v.page_count,
             v.reached_checkout, v.reached_pay, v.lab_label, v.lab_verified,
             v.probability AS live_probability, v.bucket AS live_bucket, v.type AS live_type, v.agent AS live_agent,
             v.proven AS live_proven, v.driver AS live_driver, v.scorer_version, v.feature_version, v.features,
             (SELECT a.order_id FROM assessments a WHERE a.visit_id = v.visit_id ORDER BY a.created_at DESC LIMIT 1) AS order_id,
             (SELECT a.amount FROM assessments a WHERE a.visit_id = v.visit_id ORDER BY a.created_at DESC LIMIT 1) AS order_amount,
             (SELECT a.decision FROM assessments a WHERE a.visit_id = v.visit_id ORDER BY a.created_at DESC LIMIT 1) AS order_decision,
             (SELECT f.outcome FROM feedback f JOIN assessments a USING (assessment_id) WHERE a.visit_id = v.visit_id ORDER BY f.created_at DESC LIMIT 1) AS order_outcome,
             -- As of Pay (ML_ENABLED): the feature vector a Pay decision could know, as pay_f_* columns.
             (SELECT a.features_at_pay FROM assessments a WHERE a.visit_id = v.visit_id AND a.features_at_pay IS NOT NULL ORDER BY a.created_at DESC LIMIT 1) AS pay_features,
             -- The shadow ML model's opinion (comparison only, like live_*): never a feature.
             v.model_version, v.model_score AS model_p_automated, v.model_agent, v.model_location
      FROM merchant_visits v JOIN lab_sessions s ON s.merchant_id = v.merchant_id AND s.session_id = v.session_id""")
    h_vis = q(hp, """
      SELECT 'honeypot' AS source, visit_id, NULL AS merchant_id, session_id::text, false AS livemode, first_at, last_at, page_count,
             NULL::boolean AS reached_checkout, NULL::boolean AS reached_pay, lab_label, lab_verified,
             probability AS live_probability, bucket AS live_bucket, type AS live_type, agent AS live_agent, proven AS live_proven,
             NULL AS live_driver, scorer_version, feature_version, features,
             NULL AS order_id, NULL::bigint AS order_amount, NULL AS order_decision, NULL AS order_outcome,
             NULL::jsonb AS pay_features, NULL AS model_version, NULL::real AS model_p_automated, NULL AS model_agent, NULL AS model_location
      FROM visit_scores""")
    visits = pd.concat([m_vis, h_vis], ignore_index=True)
    lab = runs[["label", "kind", "agent", "agent_location", "flow", "created_by_kind", "verdict"]].rename(columns={
        "kind": "label_kind", "agent": "label_agent", "agent_location": "label_agent_location", "flow": "label_flow",
        "created_by_kind": "label_source", "verdict": "label_order_verdict"})
    visits = visits.merge(lab, how="left", left_on="lab_label", right_on="label").drop(columns=["label"])
    # Ground truth only from verified runs; anything else stays unlabelled (NaN), never "human".
    for col in ["label_kind", "label_agent", "label_agent_location", "label_flow", "label_source", "label_order_verdict"]:
        visits.loc[~visits["lab_verified"].fillna(False).astype(bool), col] = None
    visits = expand_pay_features(expand_features(visits))

    # ------------------------------------------------------------------ events (raw) and pages
    m_ev = q(mc, """
      WITH lab_sessions AS (SELECT DISTINCT merchant_id, session_id FROM merchant_events WHERE lab_verified)
      SELECT 'merchant' AS source, e.event_id::text, e.merchant_id, e.session_id::text, e.kind, e.name, e.created_at,
             e.page_view_id, e.path, e.user_agent, e.accept_language, e.identity, e.data, e.lab_label, e.lab_verified
      FROM merchant_events e JOIN lab_sessions s ON s.merchant_id = e.merchant_id AND s.session_id = e.session_id""")
    h_ev = q(hp, """
      SELECT 'honeypot' AS source, NULL AS event_id, NULL AS merchant_id, session_id::text, kind, NULL AS name, created_at,
             page_load_id AS page_view_id, path, NULL AS user_agent, NULL AS accept_language, NULL::jsonb AS identity, data, lab_label, lab_verified
      FROM client_signals""")
    events = pd.concat([m_ev, h_ev], ignore_index=True)
    beh = events[events["kind"] == "behavior"].copy()
    beh["clientT"] = beh["data"].map(lambda d: (d or {}).get("clientT") or (d or {}).get("t") or 0)
    beh = beh.sort_values(["source", "session_id", "page_view_id", "clientT"]).groupby(["source", "session_id", "page_view_id"], dropna=False).tail(1)
    rows = []
    for _, r in beh.iterrows():
        d = r["data"] or {}
        b = d.get("behavior") or {}
        row = {"source": r["source"], "session_id": r["session_id"], "page_view_id": r["page_view_id"], "path": r["path"],
               "created_at": r["created_at"], "lab_label": r["lab_label"], "lab_verified": r["lab_verified"],
               "visibility": d.get("visibility"), "foreign_count": (d.get("foreign") or {}).get("count"),
               "artifacts": len(d.get("artifacts") or []), "known_artifact": any(isinstance(a, dict) and a.get("known") for a in (d.get("artifacts") or []))}
        for k, v in b.items():
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                row[f"b_{k}"] = v
            elif isinstance(v, dict):
                for k2, v2 in v.items():
                    if isinstance(v2, (int, float)) and not isinstance(v2, bool):
                        row[f"b_{k}_{k2}"] = v2
            elif isinstance(v, list):
                row[f"b_{k}_n"] = len(v)
        row["clicks_json"] = json.dumps(b.get("clicks") or [], separators=(",", ":"))
        row["key_intervals_json"] = json.dumps(b.get("keyIntervals") or [], separators=(",", ":"))
        rows.append(row)
    pages = pd.DataFrame(rows)
    events = as_json_text(events, ["identity", "data"])

    # ------------------------------------------------------------------ write
    out_dir = os.path.join(OUT, TODAY)
    os.makedirs(out_dir, exist_ok=True)
    tables = {"runs": runs, "visits": visits, "pages": pages, "events": events}
    for name, df in tables.items():
        df.to_parquet(os.path.join(out_dir, f"{name}.parquet"), index=False)
    labelled = visits[visits["label_kind"].notna()]
    manifest = {
        "snapshot": TODAY,
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "code_version": os.environ.get("DEPLOYED_SHA", "unknown"),
        "feature_versions": sorted(x for x in visits["feature_version"].dropna().unique().tolist()),
        "scorer_versions": sorted(x for x in visits["scorer_version"].dropna().unique().tolist()),
        "rows": {k: int(len(v)) for k, v in tables.items()},
        "labelled_visits": int(len(labelled)),
        "label_balance": {str(k): int(v) for k, v in labelled["label_kind"].value_counts().items()},
        "label_agents": {str(k): int(v) for k, v in labelled["label_agent"].fillna("human/none").value_counts().items()},
        "visits_without_features": int(visits[[c for c in visits.columns if c.startswith("f_")]].isna().all(axis=1).sum()) if any(c.startswith("f_") for c in visits.columns) else int(len(visits)),
        "columns": {k: list(map(str, v.columns)) for k, v in tables.items()},
    }
    with open(os.path.join(out_dir, "manifest.json"), "w") as fh:
        json.dump(manifest, fh, indent=2)
    # The dataset explains itself: the README ships with every snapshot.
    readme = os.path.join(os.path.dirname(os.path.abspath(__file__)), "README.md")
    if os.path.exists(readme):
        with open(readme) as src, open(os.path.join(out_dir, "README.md"), "w") as dst:
            dst.write(src.read())

    bucket = os.environ.get("DATASET_BUCKET")
    if bucket:
        try:
            import boto3
            s3 = boto3.client("s3")
            for fname in sorted(os.listdir(out_dir)):
                for prefix in (f"datasets/{TODAY}", "datasets/latest"):
                    s3.upload_file(os.path.join(out_dir, fname), bucket, f"{prefix}/{fname}")
            manifest["uploaded"] = f"s3://{bucket}/datasets/{TODAY}/"
        except Exception as e:  # keep the local snapshot; report and fail the job
            print(json.dumps({"snapshot": out_dir, "s3_error": f"{type(e).__name__}: {e}"[:500]}))
            sys.exit(2)
    print(json.dumps({"snapshot": out_dir, "uploaded": manifest.get("uploaded"), "rows": manifest["rows"],
                      "labelled_visits": manifest["labelled_visits"], "label_balance": manifest["label_balance"]}))


if __name__ == "__main__":
    main()
