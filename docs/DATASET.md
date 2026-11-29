# Training dataset

*Last updated: 2026-11-29 · Phase 1 (keep, label, feature, export)*

**Using the data** (what's in S3, how to download, every column): [`infrastructure/dataset/README.md`](../infrastructure/dataset/README.md). This page is the technical design.

Everything needed to train a model (LightGBM now, sequence models later) on uHoney's visits:
labelled test runs of AI agents and humans, plus the honeypot's own traffic.

## What is kept

| Data | Where | Kept |
|---|---|---|
| Merchant test runs: every event, visit and order of a session that carried a verified run label | merchant db | **Indefinitely** (exempt from the merchant's retention, `runRetention`) |
| Other merchant traffic | merchant db | The merchant's retention (90 days); raw IP 24 h. **Not exported.** |
| Honeypot lab-run visits (`lab_verified`) | honeypot db | Indefinitely |
| Other honeypot traffic | honeypot db | 90 days; raw IP 7 days |

## Labels: one record per run

- `merchant_lab_runs` holds what was asked: kind (agent or human), agent, mode, start page, scenario,
  who created it (`created_by_kind` merchant or uhoney).
- `merchant_lab_run_results` holds what happened, reported by whoever ran it (the Manager's purchase
  matrix, `factory/purchase-matrix/report/push_result.py`) through `POST /internal/merchant-lab-runs/:label/result`:
  - where the agent ran (`agent_location`: cloud or local) and the browser;
  - flow, outcome and interventions;
  - the independently verified order: `verdict` from Stripe, order id, payment reference, amount;
  - the prompt, full transcript and run log.
- Honeypot lab runs are in the honeypot db (`lab_runs`).
- A visit is ground truth only when its label is **verified** (signed link). Unverified (typed) labels
  stay unlabelled in the export.

## Features: versioned, from the scorer's own evidence

`packages/detection/src/features.ts` builds a flat numeric vector per visit from the same evidence the
live scorer reads (requests, page-script fingerprint and behaviour, network, checks) plus each scorer
rule's weight (`sig_*`). It is stored with every scored visit (`merchant_visits.features`,
`visit_scores.features`) and versioned by `FEATURE_VERSION` (`f1`). The vector:

- never includes the scorer's outputs or labels;
- leaves missing data absent, not 0.

Bump the version when a feature's meaning changes. Existing merchant visits are filled by
`apps/merchant-api/src/scoring/backfillFeatures.ts` (run on every deploy; updates features only). Honeypot
visits are refreshed by the deploy's 30-day rescore.

## Export: nightly Parquet snapshots

`infrastructure/dataset/export.py` runs at 03:30 UTC (`export-cron.sh`, installed by `deploy.sh`) and
writes one dated snapshot:

| File | One row per | Use |
|---|---|---|
| `runs.parquet` | run (merchant + honeypot) with its result, transcript and log | labels, analysis |
| `visits.parquet` | scored visit: ids, `label_*` (from the run), `live_*` (the live scorer, for comparison only) and `f_*` features | **LightGBM**: features `f_*`, target `label_kind` (agent/human) or `label_agent` |
| `pages.parquet` | page: latest behaviour report, counters flattened, clicks and key intervals as JSON | per-page models |
| `events.parquet` | raw page-script report (`data` as JSON text) | re-deriving features, sequence models |
| `manifest.json` | — | versions, row counts, label balance, columns |

Exported visits: **merchant test-run sessions only** (no other merchant traffic), and all honeypot
visits (uHoney's own site). No raw IPs, emails or keys.

Destinations:

- `s3://$DATASET_BUCKET/datasets/<YYYY-MM-DD>/` and `datasets/latest/`, when `DATASET_BUCKET` is set in
  the server's `.env` and the instance role allows it. The bucket is private, encrypted and versioned.
- `~/datasets/<YYYY-MM-DD>/` on the server, always (last 30 kept).

Run it by hand: `infrastructure/dataset/export-cron.sh ~/network-honeypot`.

### AWS setup (once)

1. **S3 bucket** `uhoney-training-data-<account>`, us-east-1:
   - block all public access;
   - default encryption SSE-S3;
   - versioning on;
   - object ownership "bucket owner enforced".
2. **IAM role** `uhoney-dataset-export`:
   - trusted entity: EC2;
   - inline policy: `s3:PutObject`, `s3:GetObject` and `s3:ListBucket` on that bucket only.
3. Attach the role to the uHoney instance (EC2 → Actions → Security → Modify IAM role).
4. Let containers reach the instance role: metadata hop limit 2 (EC2 → Actions → Instance settings →
   Modify instance metadata options → hop limit 2, IMDSv2 required).
5. On the server, add `DATASET_BUCKET=uhoney-training-data-<account>` to `.env`.

## Loading it

```python
import pandas as pd
v = pd.read_parquet("s3://uhoney-training-data-<account>/datasets/latest/visits.parquet")
train = v[v.label_kind.notna()]
X, y = train.filter(like="f_"), (train.label_kind == "agent").astype(int)
```

Split by **run** (`lab_label`), never by visit, so one run's visits don't land in both train and test.
