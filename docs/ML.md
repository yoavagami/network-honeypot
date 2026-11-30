# ML model in shadow

*Last updated: 2026-11-30*

uHoney can run a machine-learning model next to its rules. The model is trained in the separate
**uhoney-ml** repo from the nightly training dataset ([DATASET.md](DATASET.md)). Here it only **scores and
shows**. It never changes a decision: decisions, policies and webhooks' `decision` still come from the rules
alone.

## Switches

| Level | Where | What it does |
|---|---|---|
| **Master** | `ML_ENABLED=true` in the server `.env` (default **off**), then restart merchant-api | Off: no model is loaded, nothing is scored or stored, and the dashboard shows no ML controls. **This is the emergency stop.** |
| **Score with the model** | Dashboard → Agent detection → **ML model settings** (under Training data) (every admin sees it; only a superadmin changes it) | Score every visit (live and test keys, lab or not) and every Pay request, and store the result. Takes effect within 30 s, no restart. |
| **Include the score in the API** | Same page (superadmin) | Adds a `model` object to `/v1/assess` responses and `assessment.updated` webhooks. Only takes effect while scoring is on. Nothing else in the response changes. |
| **Model version** | Same page | Which bundle to load. A bundle that fails its parity check is refused, both when saving and when loading. |

To stop from the command line, set `ML_ENABLED=false` in `.env` and run `docker compose up -d merchant-api`. Or
`UPDATE ml_settings SET scoring = false, api = false;` in the merchant database: the server picks it up within 30 s.

## What happens when scoring is on

| Moment | What runs | Stored in |
|---|---|---|
| Every 10 s | Visits whose features changed since their last model score, or that were scored by another version, are scored from the stored whole-visit `features`. This also backfills old visits after switching on, in batches of 300. | `merchant_visits.model_*` |
| `/v1/assess` (Pay) | The feature vector **as of Pay** (`features_at_pay`; stored whenever `ML_ENABLED`) and the model's score of it. Under a millisecond. On any error the score is null and the assessment is unaffected. | `assessments.features_at_pay`, `model_at_pay` (+ `response.model` when the API switch is on) |
| Deploy (and on demand) | **Backtest of earlier orders:** `apps/merchant-api/src/ml/backfillPay.ts` rebuilds each earlier order's features as of its Pay request (the session's events cut at the assess event) and stores them as `features_at_pay`. The 10-second tick then scores them. It never changes an assessment's response or decision. | `assessments.features_at_pay`, `model_at_pay` |
| Nightly export | `model_*` columns (comparison only, like `live_*`) and `pay_f_*` (features as of Pay) | `visits.parquet` |

The scoring runs on its own timer, outside the rules' scoring transaction, so a slow or failing model can't delay
or break the rules.

## Dashboard

Showing or hiding ML data is a per-browser choice: the **Show ML data** switch on the ML model settings page, or the
same **Show ML score** tick-box on the data pages. It only shows data while scoring is on. It's on:
- Traffic & orders;
- the visit page;
- the test-run page.

Ticking it shows:
- **ML score** and **ML agent** columns, with "⚠ differs" when the model and the rules land on different sides of 0.5.
  The Orders list has **ML score at Pay** and ML agent columns, and the order page an **ML model at Pay** panel;
- **Filters** (visits and orders): ML disagrees with rules, ML says automated, ML says human, scored by ML, and which agent the model named;
- **Visit page:** the model's P(automated) next to the rules' P(AI agent), plus the bot, agent and browser
  answers, the top 5 features with which way each pushed, and the score at Pay;
- **Test-run page:** whether the model got the run right (agent run: any visit ≥ 0.5; manual run: every visit < 0.5).

Merchants never see any of it: the /m dashboard and its queries don't read `model_*`.

## Model bundles

A bundle is a folder `m-<date>-<hash>/`: `model.json`, one LightGBM JSON per head, `parity.json` and
`card.md`. The format and the scoring rules are in uhoney-ml's `docs/MODEL_BUNDLE.md`.
`apps/merchant-api/src/ml/bundle.ts` is a line-by-line port of uhoney-ml's reference scorer, and it must
reproduce `parity.json` before a bundle is used.

How bundles get here:

```
uhoney-ml (Mac): train → export → publish <version>
   └─► S3 s3://uhoney-training-data-…/models/<version>/
          └─► server: infrastructure/ml/sync-models.sh (cron, every 10 min) → ~/uhoney-models/<version>/
                 └─► merchant-api: /models (read-only mount) → listed in the dashboard → chosen there
```

The instance role (`uhoney-dataset-export`) has an inline policy, `uhoney-models-s3`, that allows Get, Put and List
on `models/*`, but not delete: published models are never removed by mistake.

## Training data this adds

`features_at_pay` is the cut-off a Pay decision really has. A model trained on whole-visit features has seen the
confirmation page. uhoney-ml will move to `pay_f_*` once there are enough Pay-time vectors.
