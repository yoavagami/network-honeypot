# uHoney training data

*Last updated: 2026-11-29 · feature version `f1`*

This dataset is for training models that tell **AI agents from humans** on shop sites. It contains
labelled test runs of real AI agents (Claude in Chrome, Perplexity Comet…) and humans, plus all
traffic on uHoney's own honeypot shop. It's rebuilt every night from uHoney's databases and saved to
S3 as Parquet files.

A copy of this file is uploaded with every snapshot (`README.md`). The source is
`infrastructure/dataset/README.md` in the uHoney repo; the technical design is in `docs/DATASET.md`.

## The flow: from a test run to a training row

```
1. Create a test run    /m → Visits → Test runs, or admin Merchant traffic → a signed ?lab= link
                        (stored: merchant_lab_runs: kind agent/human, agent, mode, scenario, who created it)
2. Run it               the agent, or a person, opens the link and shops. The uHoney tag sends every page's
                        reports, labelled with the run (stored: merchant_events, raw)
3. Score it             uHoney's scorer builds each visit: the live verdict plus a feature vector
                        (stored: merchant_visits.features, feature_version)
4. Order and outcome    the shop's server asks uHoney at Pay; the order is linked to the visit and,
                        once final, gets confirmed_agent / confirmed_human (stored: assessments, feedback)
5. Report the result    the Manager uploads what actually happened: where the agent ran (cloud or local),
                        interventions, the Stripe-verified order, the full transcript and log
                        (stored: merchant_lab_run_results)
6. Export (03:30 UTC)   everything above → Parquet → S3 (this dataset)
```

Labelled data is **never deleted**. Unlabelled merchant traffic is deleted after 90 days and is
**not** in this dataset.

## Where it is in S3

Bucket `uhoney-training-data-481838970229` (us-east-1). It's private, encrypted and versioned.

```
s3://uhoney-training-data-481838970229/
  datasets/
    2026-11-29/            one folder per night (a fixed snapshot: use these to make training reproducible)
      README.md            this file
      manifest.json        what's inside: row counts, label balance, versions, columns
      runs.parquet
      visits.parquet
      pages.parquet
      events.parquet
    2026-11-30/
    …
    latest/                always the newest snapshot (same files)
```

The server also keeps the last 30 snapshots in `~/datasets/<date>/` on the uHoney host.

## How to download

You need AWS credentials that can read the bucket: your console login, CloudShell, or an IAM user or
role with `s3:GetObject` and `s3:ListBucket` on it. The server's role can write there; your Mac's
`travel-app-deploy` user can't read it.

**Console:** S3 → `uhoney-training-data-481838970229` → `datasets/` → a date → select the files → Download.

**CLI** (on your Mac with a profile that has read access, or in CloudShell):

```bash
aws s3 ls s3://uhoney-training-data-481838970229/datasets/                      # list snapshots
aws s3 sync s3://uhoney-training-data-481838970229/datasets/latest ./uhoney-data    # newest
aws s3 sync s3://uhoney-training-data-481838970229/datasets/2026-11-29 ./uhoney-data-2026-11-29
```

**Python**, straight from S3 (`pip install pandas pyarrow s3fs`):

```python
import pandas as pd
base = "s3://uhoney-training-data-481838970229/datasets/latest"
visits = pd.read_parquet(f"{base}/visits.parquet")
runs = pd.read_parquet(f"{base}/runs.parquet")
```

**From the server** (no AWS needed), a given date:
`scp -i network-honeypot-key.pem -r ubuntu@34.193.16.150:datasets/2026-11-29 ./`

## What's inside

### `manifest.json`
Snapshot date, the code version that made it, feature and scorer versions, row counts per file, how
many visits are labelled, the agent/human balance, the agents covered, and every file's columns.
**Read this first.**

### `runs.parquet`: one row per labelled run (the labels)

| Column | Meaning |
|---|---|
| `source` | `merchant` (a test run on a merchant site) or `honeypot` (a lab run on uhoney.shop) |
| `label` | The run's id, e.g. `m.mer_T0D099B6.comet-i8db54`. Joins to `visits.lab_label` |
| `merchant_id`, `company` | Which shop |
| `kind` | **`agent` or `human`**: the ground truth |
| `agent`, `agent_mode` | Which agent (`claude_in_chrome`, `comet`…) and mode (e.g. Comet "Run task" / Computer) |
| `scenario`, `notes`, `start_url` | What the run was asked to do |
| `created_by_kind`, `created_by` | `merchant` or `uhoney`, and who. Lets you choose which runs to train on |
| `created_at`, `expires_at`, `closed_at` | Run lifetime |
| `agent_location` | **`cloud` or `local`**: where the agent's browser actually ran (e.g. Comet in Perplexity's cloud vs your Comet) |
| `browser`, `flow`, `outcome`, `interventions` | How the run went (outcome: completed / needs_takeover / timeout / agent_gave_up / driver_error) |
| `verdict`, `order_id`, `payment_ref`, `amount_cents` | The independently verified order (Stripe test mode): `pass` = exactly the order asked for |
| `prompt`, `transcript`, `run_log` | The exact task given, the agent's full transcript, and the timestamped run log |
| `details` | JSON: the Manager's raw driver and verification records |

### `visits.parquet`: one row per visit (train LightGBM here)

| Columns | Meaning |
|---|---|
| `source`, `visit_id`, `merchant_id`, `session_id`, `livemode`, `first_at`, `last_at`, `page_count`, `reached_checkout`, `reached_pay` | What the visit was |
| `lab_label`, `lab_verified` | The run label it carried, and whether the signed link checked out |
| `label_kind`, `label_agent`, `label_agent_location`, `label_flow`, `label_source`, `label_order_verdict` | **Targets**, copied from the run. Set **only** for verified runs; empty means unlabelled, never "human" |
| `order_id`, `order_amount`, `order_decision`, `order_outcome` | The order at Pay, uHoney's decision, and the recorded outcome |
| `live_probability`, `live_bucket`, `live_type`, `live_agent`, `live_proven`, `live_driver` | What the **live scorer** said. For comparison only: **don't train on these** |
| `scorer_version`, `feature_version` | Versions behind the row |
| `f_*` | **The features.** About 100 numeric columns; empty = not measured |
| `pay_f_*` | The same features **as of Pay** (the cut-off a Pay decision really has). Filled once ML is enabled on the server (`docs/ML.md`); empty before that or without a Pay |
| `model_version`, `model_p_automated`, `model_agent`, `model_location` | What the **shadow ML model** said (`docs/ML.md`). Like `live_*`: for comparison only, **don't train on these** |

Feature groups (`f_` prefix):

| Group | Examples |
|---|---|
| `req_*` | Requests, HTML pages, assets, POSTs, 4xx, timing gaps, verified/spoofed identity, Tor, library user agents |
| `client_*`, `dom_*` | Whether the tag reported, and how much (fingerprint reports, share of pages with behaviour data), injected agent markers |
| `beh_*` | Behaviour totals: mouse moves and distance, clicks, keys (by kind), input types, scrolls, focus/blur, untrusted events, key-gap median and std |
| `click_*` | Click quality: trusted share, centred share, offset from centre, time since last mouse move, moves before the click |
| `fp_*` | Browser fingerprint: webdriver, CPU, memory, platform, screen and window chrome, time zone (UTC?), fonts, plugins, WebGL software renderer |
| `chk_*` | Consistency checks between the page and the request (user agent, language, OS, time zone…): 1 match, −1 mismatch, 0 unknown |
| `in_*`, `ctl_*`, `env_*` | The scorer's derived evidence: centred clicks, think-then-act pauses, script-filled fields, agent/human pages, handover |
| `sig_*` | The weight of each scorer rule that fired (absent = didn't fire) |

Merchant visits are included only from test-run sessions. Honeypot visits are all included (uHoney's
own site); most are unlabelled bots and scanners.

### `pages.parquet`: one row per page
The latest behaviour report for each page: `source`, `session_id`, `page_view_id`, `path`,
`lab_label`, `visibility`, injected-element counts, `known_artifact`, every behaviour counter as
`b_*`, plus `clicks_json` (each click: time, position, offset from centre, trusted, mouse-down, moves
before) and `key_intervals_json` (gaps between key presses, ms). Use it for per-page models, or to
see how a run unfolded.

### `events.parquet`: raw page-script reports
Every report the tag sent in those sessions: `kind` (page / fp / behavior / probe / event / assess),
`created_at`, `page_view_id`, `path`, `user_agent`, `identity` (JSON) and `data` (JSON, the full
report). Use it to re-derive features, or for sequence models.

## Training notes

- **Target:** `label_kind == "agent"` (binary). For "which agent": `label_agent`. For the hardest case: `label_agent_location`.
- **Features:** `visits.filter(like="f_")`. LightGBM handles the empty values natively.
- **Split by run** (`lab_label`), never by visit, or a run's visits leak between train and test.
- **Only compare like with like:** filter on one `feature_version`.
- **Balance:** agents vastly outnumber humans so far. Check `manifest.label_balance`, and weight classes or collect more human runs.
- **Don't use `live_*` as features.** They're the current scorer's opinion. Compare your model against them instead.

```python
import lightgbm as lgb
v = visits[visits.label_kind.notna() & (visits.feature_version == "f1")]
X, y = v.filter(like="f_"), (v.label_kind == "agent").astype(int)
model = lgb.LGBMClassifier(n_estimators=300, learning_rate=0.05).fit(X, y)
```

## Privacy

- No raw IP addresses, emails, passwords, card data or API keys.
- Test runs use made-up identities and Stripe test cards.
- Real shoppers' traffic on merchant sites is not exported.
- Honeypot visitors are bots and scanners on uHoney's own decoy shop. Their network, user agent and behaviour are included, without IPs.

## Operating it

| Task | How |
|---|---|
| Run an export now | On the server: `~/network-honeypot/infrastructure/dataset/export-cron.sh ~/network-honeypot` |
| Export log | `~/datasets/export.log` on the server |
| Add a run's result | Manager repo: `python3 factory/purchase-matrix/report/push_result.py runs/<matrix>/<run>` (or `--all`) |
| Change a feature | Edit `packages/detection/src/features.ts`, bump `FEATURE_VERSION`. The deploy backfills merchant visits |
| AWS setup | Bucket and role `uhoney-dataset-export` (write to `datasets/` only), attached to the server; metadata hop limit 2 |
