# AGENTS.md: start here (for Claude and any other coding agent)

> **Written:** 2026-12-23 · **Describes commit:** `15cbaac` (main, "Merge pull request #31 … fix/stale-run-cookie")
>
> This file is a snapshot. Before trusting the "Current state" section, see what changed since it was written:
>
> ```bash
> git fetch origin && git log --oneline 15cbaac..origin/main
> ```
>
> If that prints commits, read them (and `docs/integrate/changelog.md`), then update this file in the same PR
> as your change: new date, new commit, and the state sections. Keep it short; link to docs instead of copying them.

## What this repo is

Two products in one monorepo (pnpm workspaces, TypeScript, Postgres, Docker Compose):

1. **The honeypot** (the origin of the repo): a realistic public site at `uhoney.shop` that attracts and observes
   bots, scanners and AI agents. `apps/honeypot`, `apps/admin-api`, `packages/detection`, `packages/db`.
2. **uHoney, the merchant product** built on top of it: merchants put a tag on their shop and call uHoney at Pay
   to learn whether an AI agent or a person is paying. `apps/merchant-api`, `packages/merchant-*`, `packages/identity`.

`apps/admin-web` serves both dashboards: the **admin console** (`/`, for uHoney staff) and the **merchant portal** (`/m`).

| Piece | Where | Read first |
|---|---|---|
| Merchant API contract | `packages/merchant-contract/openapi.json` | `docs/merchant/CONTRACT.md` |
| Merchant API, dashboard API, workers | `apps/merchant-api` (`/v1/*`, `/m/api/*`, `/internal/*`) | `docs/merchant/OPERATIONS.md` |
| Browser tag (`/v1/tag.js`, now 1.2.1) | `apps/merchant-api/src/tag.ts` (loader + textual patches over `apps/honeypot/static/app.js`) | header of `tag.ts` |
| Merchant helpers ("the SDK") | `docs/integrate/snippets/node/uhoney.mjs`, `docs/integrate/snippets/php/uhoney.php` | `docs/integrate/steps/05-assess.md` |
| Merchant guides + coding-agent file | `docs/integrate/**` → built into `apps/merchant-api/generated/` (`agent.md`, `llms.txt`, `developer.html`) | `docs/integrate/agent/header.md` |
| Merchant portal (`/m`) | `apps/admin-web/src/pages/MerchantPortal.tsx` | — |
| Admin console | `apps/admin-web/src/pages/*`, `apps/admin-api` | `docs/API.md` |
| Agent identity checks | `packages/identity` (UA claims, Web Bot Auth, published IP ranges, reverse DNS) | `docs/AGENT_SENSING.md` |
| Scoring | `packages/detection` (shared with the honeypot), `apps/merchant-api/src/scoring/` | `docs/DETECTION.md` |
| ML (shadow only) | `apps/merchant-api/src/ml/`; models are trained in the separate `uhoney-ml` repo | `docs/ML.md` |
| Training data | nightly Parquet export to S3 | `infrastructure/dataset/README.md`, `docs/DATASET.md` |
| Old SDK experiments | `SDK/` in older clones only; not part of the product | — |

## How a merchant uses it (the flow to keep in your head)

1. **Onboarding:** the merchant requests access at `uhoney.shop/merchants` → an admin approves it in
   **Merchants** (creates `mer_…`, a test site key and a 7-day owner invite link; no email is sent, the
   admin copies the link) → the owner accepts at `/m/invite/<token>`, sets a password, accepts the terms →
   lands on **Integration**, creates a test secret key, follows the 8-step guide or hands
   `/integrate/v1/agent.md` to their coding agent. Live keys need a verified domain.
2. **In the browser:** the tag sends beacons to `POST /v1/collect` (site key `pk_`), gets a session token,
   adds it to checkout forms as `uhoney_token`, and sends `pay_clicked` when Pay is pressed.
3. **On the merchant's server, before the charge:** `POST /v1/assess` (secret key `sk_`) with the token, the
   order and the visitor's request. **300 ms timeout, fail open** — that is a contract rule; the guide says
   never above 1 s. The response carries `driver`, `agent`, `score`, `decision` (allow / confirm / block; the
   default policy never blocks), `final: false`.
4. **After the visit ends:** the `assessment.updated` webhook carries the final verdict.

What the merchant portal shows, and from where:

| Page | Data source | Consequence |
|---|---|---|
| **Live** | visits active in the last 10 min + Pay events in the last 30 min (`pay_clicked` from the tag **or** an assess) | A Pay can appear here even when the server's assess never arrived |
| **Orders** | the `assessments` table only (one row per `/v1/assess` that succeeded) | If the merchant's assess call times out or fails, **there is no order** |
| Visits, Test runs | merchant visits; signed test-run links (`m.<merchant_id>.<name>`) | |
| Integration | `/v1/integration/status` checks (`key_valid`, `tag_seen`, `token_issued`, `pay_event_seen`, `assess_called`, `assess_headers`, `assess_latency` < 100 ms server time, `webhook_delivered`, `domain_verified`) | Start here when "it doesn't show up" |
| Settings | keys, domains, team, webhooks, policy | |

## Current state (as of 2026-12-23)

- **Deployed:** uhoney.shop serves tag **1.2.1** (checked 2026-12-23), which matches main at `15cbaac` (PR #31).
  Admin console and merchant portal at `https://<admin domain>:8443` (`/m` for merchants).
- **Open PRs:** none.
- **Recently merged:** #31 a leftover test-run cookie no longer labels a regular purchase; #26–#30 ML model in
  shadow (off by default, `ML_ENABLED`), ML on payments, data-sufficiency warnings; #25 console split into
  Agent detection / Honeypot areas, "Test runs only" filters.
- **Off / not built:** ML never changes decisions; `legitimacy` and `intent` are returned but not evaluated;
  `evidence_entries` exists but nothing writes it; no email sending; rate limits are in-memory (one instance);
  the merchant service shares the honeypot's server.
- **Test merchant:** uChoco (`~/yoav/chocolate-shop`, github.com/yoavagami/uchoco, `uchoco.shop` /
  `test.uchoco.shop`) is integrated and is where agent runs happen. Running uChoco **locally**, the round
  trip to uhoney.shop is ~0.5–0.65 s, so a 300 ms assess times out and those orders never reach **Orders**.

## Planned: Agent Readiness (not built yet; decided 2026-12-23)

A scan of any website for how well AI agents can find, understand and **buy** from it. It shows in Admin →
Readiness and, for a merchant's **verified** domains, in the merchant portal. The full plan, including the field
tests and the API, is `docs/agent-readiness/product-discovery.md` (§0); it may still be on the branch
`docs/agent-readiness-discovery` until merged.

- **Decisions:**
  - It's built inside uHoney but must stay separable, so follow the boundaries below.
  - It starts free (one `free_beta` plan, with entitlements checked server-side from day 1).
  - It starts with one agent; the agent becomes selectable later, through an agent registry.
  - **Every run is executed by uHoney** (our runners and accounts), never by the merchant.
  - Scans are first run from a Claude Code session, on the user's explicit request, and pushed to AWS through the
    runner protocol.
- **Module boundaries (keep them):**
  - `packages/readiness-core` holds the ScanResult schema, rubric and scoring as pure TypeScript, with **no imports
    from other uHoney packages**.
  - `packages/readiness-server` is a Fastify plugin. It owns the `/internal/readiness/*` and
    `/m/api/readiness/*` routes, the `readiness` Postgres schema and its own DB role. Its only foreign reference is
    an FK-less `merchant_id`.
  - It reaches uHoney only through an adapter that merchant-api supplies: `resolveMerchantForHost`,
    `authMerchant`, `authAdmin`, `withTenant`.
  - admin-api reaches it only over internal HTTP, the same way it reaches merchant-api for the Merchants pages.
  - UI lives in `apps/admin-web/src/readiness/` and calls only readiness endpoints.
  - The runner (`apps/readiness-runner`) talks only through the runner protocol, with its own token (`rk_…`).
  - To separate later: move the plugin into its own service, dump the `readiness` schema to its own database, and
    implement the adapter over HTTP. Callers don't change.
- **Rules:**
  - The server recomputes scores from findings and never trusts a runner's score.
  - A run is shown to a merchant only if its host is one of that merchant's verified domains.
  - Scanners stop before payment and never enter personal data or bypass CAPTCHAs on sites we aren't authorized
    for.
  - Browser workers never run on the shared honeypot host.

## Working here

- **Local clones:** `~/yoav/network-honeypot` is an old checkout (40+ commits behind on 2026-12-23).
  `~/yoav/network-honeypot-merchant` tracks main. Check `git log -1` and fetch before reading either.
- **Commands:** `pnpm test`, `pnpm typecheck`, `pnpm build`; merchant guides: `pnpm --filter @honeypot/app-merchant-api build:docs`
  (`test/docs.test.ts` checks the generated files are current). Postgres-backed tests need `MERCHANT_TEST_PG_URL`.
- **Deploy:** `infrastructure/aws/deploy.sh` ships `git archive HEAD` (committed code only) and runs migrations.
  Deploying is the user's call; don't deploy unless asked.
- **Contract rules:** additive changes only within v1; update `openapi.json`, the runtime schemas and
  `docs/integrate/changelog.md` together (the contract test checks they agree).
- **Privacy rules:** never send or store `cookie` / `authorization` headers, names, emails or clear-text
  addresses; merchants never see uHoney's internal lab labels; every query for merchant data goes through
  `withMerchant()` (row-level security).
- **Secrets:** `.env` files and `/etc/*.env` hold real keys. Never print them, commit them, or paste them into chats or PRs.
- **Several sessions work on these repos at once** (Claude Code sessions, other agents). Work on a branch or in
  your own worktree, don't stop processes or servers you didn't start, and say what you changed when you hand off.
