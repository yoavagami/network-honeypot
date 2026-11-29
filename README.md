# uHoney

*Last updated: 2026-11-29*

## What this repo does

uHoney tells online shops **whether a visitor is a human or an AI agent**, such as Claude in Chrome,
ChatGPT agent, Comet or a scraper, and which one. It does this two ways, from one codebase:

1. **The honeypot** (`uhoney.shop`): our own realistic-looking shop and fake API that attracts bots, scanners
   and AI agents, records everything they do, and scores each visit. An admin dashboard shows the traffic, the
   agents and the detections. This is where we study agents and tune detection.
2. **The merchant platform**: other shops add the uHoney **tag** (a script) to their site and call
   **`/v1/assess`** from their server when the shopper presses Pay. uHoney answers with a verdict (human or
   agent, which agent, and how sure it is) and a decision (allow, confirm or block, from the merchant's policy).
   Merchants get their own dashboard at `/m` for keys, domains, visits, orders and webhooks.

Both use the same detection code. Test traffic we run ourselves is labeled through **lab runs**: a signed
`?lab=` link that tags a browser's visit as ground truth, so accuracy can be measured and data collected
for training.

## How it fits together

```
honeypot visitors ──► nginx ──► apps/honeypot ─────────────► Postgres "honeypot" db
merchant sites ──tag──► nginx ──► apps/merchant-api ───────► Postgres "merchant" db (one merchant per row, enforced by row-level security)
merchant servers ──/v1/assess──┘        ▲
merchant users ──► apps/admin-web /m ───┘
uHoney admins ──► apps/admin-web ──► apps/admin-api ──► both databases (merchant data via merchant-api /internal)
```

| Folder | What it is |
|---|---|
| `apps/honeypot` | The public decoy site and fake API: what bots and agents touch |
| `apps/merchant-api` | Merchant platform: `/v1/*` public API (tag beacons, assess, feedback), `/m/api/*` merchant dashboard, `/internal/*` for admin-api, plus scoring, webhook and retention workers. Also serves the tag (`tag.ts`) and the integration guides |
| `apps/admin-api` | Authenticated API for uHoney admins (sessions, CSRF, audit log), including lab runs (`routes/lab.ts`) and the merchants views |
| `apps/admin-web` | React dashboards: the uHoney admin dashboard **and** the merchant portal (`/m`, `pages/MerchantPortal.tsx`) |
| `packages/detection` | Detection and agent scoring, pure and unit-tested. Also lab-link signing (`labToken.ts`) |
| `packages/identity` | Who claims to be which agent: user agents, Web Bot Auth, published agent IP ranges, Tor, reverse DNS |
| `packages/db`, `packages/merchant-db` | Schemas and migrations for the two databases |
| `packages/merchant-contract` | The merchant API contract (OpenAPI and runtime schemas) |
| `packages/types`, `packages/logging` | Shared event types; logger with redaction |
| `infrastructure/` | nginx, Docker, VPS/EC2 bootstrap and deploy scripts |
| `docs/` | Design and operations docs (see below) |

## Run it locally

```bash
pnpm install
cp .env.example .env            # fill in secrets; nothing security-sensitive has a default
docker compose up -d postgres
pnpm migrate && pnpm seed
docker compose up -d --build    # honeypot http://localhost:8080 · admin dashboard http://localhost:8081
```

Merchant platform locally (merchant-api and the `/m` portal): see
[`docs/merchant/OPERATIONS.md`](docs/merchant/OPERATIONS.md) → *Local development*.

Checks: `pnpm test` · `pnpm typecheck`. Postgres-backed merchant tests run when `MERCHANT_TEST_PG_URL` is set.

## Deploy

One hardened server (AWS EC2) with Docker Compose. `infrastructure/aws/deploy.sh` deploys the honeypot and
the merchant platform together. The server is shared with other projects, so read the checklist first:
[`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) (§6 is the security checklist; don't skip it).

## Docs: where to look

| Question | Doc |
|---|---|
| How is the system built? | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/DATA_MODEL.md`](docs/DATA_MODEL.md) |
| How are agents detected and scored? | [`docs/DETECTION.md`](docs/DETECTION.md), [`docs/AGENT_SENSING.md`](docs/AGENT_SENSING.md) |
| Merchant platform: what runs where, who sees what, operations | [`docs/merchant/OPERATIONS.md`](docs/merchant/OPERATIONS.md) |
| Merchant API contract (assess, webhooks, errors) | [`docs/merchant/CONTRACT.md`](docs/merchant/CONTRACT.md) |
| How a shop integrates (guide for people and coding agents) | [`docs/integrate/`](docs/integrate), served at `/integrate/v1/agent.md` |
| Acceptance test for a new merchant site | [`docs/merchant/TEST_RUN_SHEET.md`](docs/merchant/TEST_RUN_SHEET.md) |
| Security, threat model, privacy | [`docs/SECURITY.md`](docs/SECURITY.md), [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md), [`docs/PRIVACY.md`](docs/PRIVACY.md) |
| What's done and what's next | [`docs/ROADMAP.md`](docs/ROADMAP.md) |
| Admin API reference | [`docs/API.md`](docs/API.md) |
| Device SDK plans | [`SDK_V2_IMPLEMENTATION_PLAN.md`](SDK_V2_IMPLEMENTATION_PLAN.md), [`docs/DEVICE_SDK_UPGRADE_PLAN.md`](docs/DEVICE_SDK_UPGRADE_PLAN.md), [`docs/SDK_COMBINED_SUMMARY.md`](docs/SDK_COMBINED_SUMMARY.md) |

## Local folders (this machine)

The repo is checked out in two folders that share one git history:

- `~/yoav/network-honeypot`: the main checkout. It holds the `.git` folder and is parked on an old commit (20 Nov). **Don't delete or move it.**
- `~/yoav/network-honeypot-merchant`: a git worktree on `main`. **Work here.**

## Safety

Purely defensive. It never sends requests based on visitor input, never attacks visitors, and never stores real
credentials. Merchants only ever see their own data. See [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) §6.
