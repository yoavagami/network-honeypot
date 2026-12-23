# Agent Readiness: running scans and ingestion (phase 1)

Agent Readiness measures how well AI shopping agents can find, understand and buy from a site. The plan and
the decisions behind it are in `product-discovery.md` (§0); this page covers what is built and how to run it.

## What is built

| Part | Where | What it does |
|---|---|---|
| Rubric and scoring | `packages/readiness-core` | ScanResult v1 schema, rubric 0.3 (Found and Bought), `scoreScan`, evidence limits, "Fix with AI" recipes (`fixes.ts`) and plan features (`features.ts`). Pure TypeScript, no uHoney imports. |
| Server module | `packages/readiness-server` | Runner protocol, admin and merchant routes, screenshot store (S3) and deletion. Talks to uHoney only through `ReadinessAdapter`. |
| Data | `packages/merchant-db/migrations/0011_readiness.sql` | Its own `readiness` schema and `readiness_rw` role, row-level security for merchants. |
| Host | `apps/merchant-api/src/readiness.ts` | The adapter: tenancy, merchant sessions, verified domains. |
| Admin proxy | `apps/admin-api/src/routes/readiness.ts` | `/api/readiness/*` → merchant-api `/internal/readiness/*`, audited. |
| Dashboards | `apps/admin-web/src/readiness/` | Admin: Agent detection → Agent readiness. Merchant portal: Agent readiness. |
| Runner | `apps/readiness-runner` | CLI that pushes a scan result and its evidence over the SSH tunnel. |

To split it out later: move the two packages, point the adapter at uHoney's internal API instead of SQL, and
move the `readiness` schema. Nothing else in uHoney imports them except `apps/merchant-api/src/readiness.ts`.

## Scores, Fix with AI and plans (rubric 0.3)

- **Two headline questions** on commerce sites: **Bought** (can an AI agent complete a purchase: getting in, page clarity,
  search and cart, checkout) and **Found** (can AI shopping engines find and understand the products: getting in,
  discoverability, product and offer data, protocols and feeds). The overall score stays, with access and checkout weighted up.
- **Info-only checks**: a check whose second part is an agent-file topic (`llms`, `llms_txt`, `wellknown`, `mcp`, `webmcp`,
  `nlweb`, `a2a`, `agent_card`, `agents_json`, `auth_md`, `skills`, `markdown`, `ai_plugin`; see `INFO_ONLY_TOPICS`) is
  listed but worth 0 points: agents rarely fetch these files (our honeypot logs; reports/Agent commerce optimization landscape.md).
- **Fix with AI**: each failed check maps to a recipe (`RECIPES` in `fixes.ts`, most specific match wins, else the runner's
  `recommendation`). Recipes are tagged code / settings / program / info. Code fixes go into a prompt for an AI coding
  assistant; settings and programs into a checklist. The prompt is built on the server (`POST …/runs/:id/fix-prompt`), within
  the merchant's plan; copies and downloads are audited. Runners help most by using recipe check ids and sending
  `static.platform` (shopify, woocommerce, magento, bigcommerce, custom) so the steps match the shop.
- **Plans**: every feature is a switch or a limit (`FEATURES` in `features.ts`). A merchant gets the defaults, then their plan,
  then their overrides. Everything is on in `free_beta`. Superadmins edit plans under Agent readiness → Plans, which also has
  "Rescore all runs" for after a rubric change.

## The flow

1. A scan runs from Claude Code on a laptop, only when someone asks for it explicitly (claude-in-chrome, our agent).
2. The runner opens a run, uploads evidence, then submits the ScanResult:
   `POST /internal/readiness/runner/runs` → `PUT …/runs/:id/evidence/:key` → `PUT …/runs/:id/result`.
3. The server checks the result against ScanResult v1 and **computes the score itself**. Any numbers the runner sends are ignored.
4. If the host (or its www./bare twin) is a merchant's **verified** domain, the run is tied to that merchant and shows in their portal.
   Otherwise only admins see it.

There is no public endpoint. `/internal/*` is never routed by nginx, so runners reach merchant-api through an SSH
tunnel to its loopback port, and authenticate with a runner token (`rk_…`), not the internal token.

## Running a scan from Claude Code

One-time setup:

1. Admin → Agent readiness → Settings → Runner tokens → Create token (superadmin). Copy it; it is shown once.
2. Save it locally, never in the repo:
   ```
   mkdir -p ~/.config/uhoney && chmod 700 ~/.config/uhoney
   echo 'READINESS_RUNNER_TOKEN=rk_…' > ~/.config/uhoney/readiness.env && chmod 600 ~/.config/uhoney/readiness.env
   ```

Each time:

```
infrastructure/aws/readiness-tunnel.sh                     # leave it running (local port 18095)
pnpm --filter @honeypot/readiness-runner readiness ping     # token, evidence setting, agents
pnpm --filter @honeypot/readiness-runner readiness requests # scans merchants have queued
pnpm --filter @honeypot/readiness-runner readiness push result.json [--evidence dir] [--request <id>]
```

The evidence directory holds files named after the evidence keys in the result (`step-3.png`, `dom-1.txt`).
Images are resized with `sips` to the server's setting before upload. Keys the setting doesn't allow (switched off,
or "failures only") are skipped and removed from the result, so the server accepts it.

### Backfill of the 2026-12-23 field tests

`apps/readiness-runner/backfill/2026-12-23/` holds the six field-test runs (Allbirds, Target, Zara, Etsy, IKEA,
uChoco) converted to ScanResult v1 and marked `beta`. They were generated by `src/convertFieldTests.ts` from
`docs/agent-readiness/runs/2026-12-23-field-tests.json`. Push them once, after deploy:

```
pnpm --filter @honeypot/readiness-runner readiness push apps/readiness-runner/backfill/2026-12-23
```

uchoco.shop then shows in uChoco's merchant portal if its domain is verified there.

## Screenshot evidence setting

Admin → Agent readiness → Settings (superadmin changes it; every change is logged):

| Setting | Width cap | JPEG quality | Byte cap |
|---|---|---|---|
| Low | 960 px | 50 | 200 KB |
| Standard (default) | 1280 px | 60 | 350 KB |
| High | 1600 px | 75 | 700 KB |

Plus "Capture screenshots" on/off and "Only for failed checks and blocked journeys". The server enforces the caps
on every upload (it reads the image header), at most 80 images per run. Text evidence is always accepted (200 KB each).
A run keeps the setting it was opened with.

## Screenshot storage: S3

Screenshots are stored in S3 only, never in the database. merchant-api uses `READINESS_EVIDENCE_BUCKET`, or
`DATASET_BUCKET` (the training-data bucket) when that is empty, under `READINESS_EVIDENCE_PREFIX`
(default `readiness-evidence`). Objects are written with SSE-S3 (AES256) as `<prefix>/unassigned/<evidence_id>`.
Text evidence (DOM snippets, 200 KB at most each) stays in Postgres.

With no bucket configured, runners are told screenshots are off, image uploads are refused, and the settings page
says so. Text evidence still works.

The server's instance role needs one more inline policy, for the prefix only:

```
infrastructure/aws/readiness-evidence-iam.sh --print   # show it
infrastructure/aws/readiness-evidence-iam.sh           # add it to uhoney-dataset-export
```

It allows `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject` and `s3:DeleteObjectVersion` on
`<bucket>/readiness-evidence/*`, and nothing under `datasets/` or `models/`.

**Versioning.** The training-data bucket is versioned, so a plain delete would only hide an object and keep paying
for it. The server records each upload's `VersionId` and deletes that exact version, which frees the space.

## Deleting screenshots (to save space)

Deleting removes the screenshots from S3 for good. The findings, journeys and scores stay; the report then shows
fewer pictures.

| Where | Who | What |
|---|---|---|
| A run's report → Screenshots | Admin; merchant owner or developer | Delete selected, or all of that run |
| Admin → Agent readiness → Settings → Screenshot storage | Admin | See size per site; delete all of one site |
| Same panel → Delete every screenshot | Superadmin only | Everything, every site and merchant; type `DELETE ALL SCREENSHOTS` to confirm |
| Merchant portal → Agent readiness → Screenshots | Owner or developer | Delete all of their own |

Merchants can only ever reach their own screenshots (row-level security picks the rows first). Every deletion is
written to `readiness.audit`, and admin deletions to the admin audit log as well. If S3 refuses some objects, their
rows are kept and the dashboard says how many failed, so deleting again finishes the job.

## Plans

Everything is free in the beta: one `free_beta` plan (20 scan requests a month per merchant, `claude-in-chrome` only,
365 days of history). The limits live in `readiness.plans` and are checked by the server, so paid plans later are
a data change plus billing, not a rewrite. A merchant can be moved to another plan, or given overrides, in
`readiness.entitlements`.

## Who can see what

| Who | Sees | Can do |
|---|---|---|
| Admin | All runs, all evidence, requests, settings | Queue scans, delete screenshots per run or site |
| Superadmin | Same | Change the evidence setting, runner tokens, delete every screenshot |
| Merchant (owner, developer) | Runs on their verified domains only (row-level security) | Request scans of their verified domains within the plan, delete their screenshots |
| Merchant analyst | Same reports | Read only |
| Runner token | Nothing to read except the queue | Open runs, upload evidence, submit results |
