# Agent Readiness: product discovery

*Written 2026-12-23, against `main` at `15cbaac`; v2 the same day (§0: decisions, Ora, six field tests). Discovery and planning only: nothing here is implemented.*

**How to read this.** Sections 1–3 are the decision material: the verdict, what the problem really is, and the
market. Sections 4–16 are the design (framework, scoring, scanner, managed add-on, security, UX, architecture,
cost). Sections 17–21 are risks, open questions, the roadmap and the MVP. Appendix A holds the architecture
decision records; Appendix B the sources.

Every important claim carries one of four labels:

| Label | Meaning |
|---|---|
| **[Standard]** | An RFC, W3C Recommendation or long-established practice |
| **[Emerging]** | Published spec with real backers and some production use, still changing |
| **[Experimental]** | Draft, origin trial or proposal; little or no consumer adoption |
| **[Proposal]** | This document's own design or opinion |

---

## 0. Update v2 (2026-12-23, later the same day): decisions, Ora, field tests

This part **overrides** the earlier sections where they disagree. It records your decisions, a close look at Ora
(the most direct competitor), and the first six field tests, run from Claude Code. Sections 1–22 remain the
underlying design; §0.6–§0.10 replace the API, architecture and roadmap details.

### 0.1 Decisions recorded

| # | Decision (from you) | What it means for the build |
|---|---|---|
| 1 | Build inside uHoney, designed to be separated later | A self-contained `readiness` module with its own schema, its own internal API and no imports from other features (§0.7). Recorded in `AGENTS.md`. |
| 2 | Start free, through the admin and merchant dashboards | Admin → Readiness (any site) and merchant portal → Readiness (the merchant's verified domains). No public scanner page yet. |
| 3 | Field tests on complementary real e-commerce sites | Done: six sites (§0.3). |
| 4 | It becomes a product. It starts with one scanning agent; later the agent is selectable. Every run is executed by uHoney, as our agent | An agent registry (§0.8). Runs are always executed by uHoney-owned runners and accounts, never the merchant's. |
| 5 | Flow B: "do the best with this" | The kit on the merchant's domain, plus the fixes ranked by conversion impact (§0.5). The edge-served layer is held back until evidence (§0.9, Phase 4). |
| 6 | To save cost, run scans from Claude Code first, on your explicit request; results go to AWS and appear in admin, and on the merchant page when the site belongs to a merchant | The runner protocol and ingestion API (§0.6). Local and cloud runners use the same contract. |
| 7 | Tag fingerprints for freshness: yes | Tag v1.3 content fingerprints, plus a privacy note (Phase 2). |
| 8 | Free for now; plans later | Entitlement checks are built in from day 1 with a single `free_beta` plan (§0.8). |

### 0.2 Ora (ora.ai): the closest competitor

Seen on ora.ai on 2026-12-23. Ora raised $75M (Sequoia, Index, Bessemer; announced 2026-12-02).

| Ora product | What it does | Notes from inspection |
|---|---|---|
| **Ranker** (free score) | 0–100 score and A+–F grade over four layers. Two caps at 59: a bot wall or blocked crawlers, and JavaScript-only content. A public page per domain, a leaderboard, and "agent reviews". About 301k sites scanned; only 0.3% are A or above. | Weights: Discovery 20 / Access 30 / Usability 40 / Payments 10. Its ten "goals" are heavily **developer-oriented**: MCP, SDK, OpenAPI, OAuth, `auth.md`, skills.sh listing, MCP registries. |
| **Evals / Journeys** | Real agents (ChatGPT, Claude Code, Codex, "Muse", "Instinct"…) run a task on the live site and record every page, search and click. The `ax` CLI covers `ax run`, `ax journey`, `ax audit --min-score` for CI, and `ax generate-files` (llms.txt, robots, API catalog, MCP cards). | The public journey on **target.com** and **allbirds.com** was *"What does this site do and who is it for?"* with Claude Code Haiku: a **comprehension task, not a purchase**. |
| **Front** | A hosted "agent version of your site" (`yoursite.ora.sh`) that answers agents and exposes tools to book, sign up and buy. It also shows agent traffic (which assistant, which topic) and offers "let the right agents in, keep the bots out". | Same idea as our Flow B and our identity work. FAQ says people keep the normal site. |
| **Pricing** | Free: 5 pages, 100 agent answers a month. Starter $99: 25 pages, 1,000 answers. Growth $499: 250 pages, 5,000 answers. Enterprise custom (Journeys, custom evals). | Priced by **agent answers served**, not by scans. |
| **Research** | Average score 41. E-commerce averages 38, rank 17 of 27 categories. **Zara 7, Sephora 7, Levi's 2, Uniqlo 7, Uber Eats 7** (bottom ten). | Zara's 7 is "a WAF security challenge blocks the homepage". |

**What this means for us:**
1. **Don't compete on the general score or on developer-tool readiness.** Ora owns that, with a large dataset and
   a CLI.
2. **Ora's blind spot is e-commerce conversion.**
   - Its scoring rewards MCP, SDKs and OAuth, which aren't how shoppers' agents buy.
   - Its sample journeys on shops are comprehension tasks.
   - It scores Zara 7/100 although Zara publishes a working **UCP** profile (`/.well-known/ucp` →
     `ecommerce.inditex.com/za/ucp`). An agent in Google AI Mode can check out at Zara while Ora reports
     "unusable".
3. **Our positioning [Proposal]:** *"Agent conversion for shops."* Measure and raise the share of agent sessions
   that end in a paid order, by running purchase journeys and reading uHoney's live agent traffic. Ora answers
   "can agents understand and integrate with you?". We answer "do agents buy from you, and what stops them?".
4. **Front overlaps our Flow B and our identity layer.** Our edge is that uHoney already verifies agents (Web Bot
   Auth, IP ranges, spoofing verdicts) on the merchant's own traffic. Ora's "let the right agents in" is a feature
   of Front; for us it's the core product.

### 0.3 Field tests from Claude Code (2026-12-23)

**Method.**
- **Request-based checks:** a Python script sent the same requests as a browser user agent, as `Claude-User`, and
  as an honest unknown bot. It checked robots.txt and AI user-agent rules, sitemaps, llms.txt, `/.well-known/ucp`,
  MCP and API catalogs, Markdown negotiation, JSON-LD and SSR text.
- **A browser journey with Claude in Chrome:** real Chrome, NL/EUR, not signed in, optional cookies rejected. Each
  run stopped at the checkout entry, with no personal data entered and no payment.
- **Raw results:** `docs/agent-readiness/runs/2026-12-23-field-tests.json` (31 findings, in the ingestion format of §0.6), ready to push once the
  endpoint exists.

**Why these sites:** together they cover the main e-commerce shapes.

| Site | Shape it represents |
|---|---|
| Allbirds | Shopify direct-to-consumer brand, best-in-class platform |
| Target | US big-box retailer, custom stack, heavy bot protection |
| Zara | Fashion, sizes and variants, regional gating, Akamai |
| Etsy | Marketplace, seller-defined inputs, DataDome |
| IKEA | Large items, location-dependent stock and delivery, Cloudflare |
| uChoco | Our own small custom shop: the control, with verified past purchases |

| Site | Ora score | Request checks (browser / Claude-User / honest bot) | Protocol door | Browser journey (stopped before payment) | Our level |
|---|---|---|---|---|---|
| allbirds.com | 71 B | 200 / 200 / 200 | **UCP** (Shopify), llms.txt | ✅ search → PDP → size → cart → guest checkout (6 steps) | L4 UI + UCP |
| target.com | 51 C | 200 / 200 / 200 (different text per UA) | none; llms.txt | ❌ "Press & hold" human check before the homepage | **L0 for browser agents** |
| zara.com | 7 F | JS shell / **403** / **403** | **UCP** (Inditex) | ✅ reached checkout after 5 friction points (9 steps) | L4 browser / L0 fetch, UCP open |
| etsy.com | — | **403 / 403 / 403** from scripts | none; llms.txt | ❌ blocked at add-to-cart by a required "Phone number" text field | L3 |
| ikea.com | — | 200 / 200 / **403** (allowed by UA string) | **UCP** (signed) | ✅ cart → guest checkout as an equal button (7 steps) | L4 UI + UCP |
| uchoco.shop | — | 200 / 200 / 200 | none; no robots, sitemap or JSON-LD | ✅ (prior run: 5/5 real-agent purchases verified in Stripe) | L5 UI, no machine layer |

**Ten lessons that change the plan:**

1. **There are two front doors, and they have to be scored separately.**
   - The *protocol door*: UCP or ACP checkout through Google or ChatGPT.
   - The *web door*: browser and fetch agents on the site.

   Zara has the first open and the second closed. Target has neither. uChoco has only the web door, and real
   agents still bought 5/5. A single blended score (Ora's) gets all three wrong. **Change:** the report shows a
   two-door matrix (protocol path / browser path / fetch path), each with its own level.
2. **Bot protection is the number-one conversion killer, and it's invisible to merchants.** Target challenges an
   agent-driven real Chrome. Etsy and Zara return 403 to every fetch-based agent. IKEA allows "Claude-User" by user
   agent *string*, which anyone can spoof, and blocks honest new agents. **Change:** Access gets the top weight for
   commerce. The fix we recommend is "allow *verified* agents", which uHoney's identity package already decides.
   This is the natural upsell: a readiness finding leads to a uHoney rule.
3. **Structured data can contradict what the shopper sees.** Allbirds' JSON-LD says 95 **USD** while the NL page
   shows **€95,95**, and the free-shipping banner says "over $100" while the cart says "spend €4 more". An agent
   quoting structured data gets the price and the shipping threshold wrong. **Change:** a new critical check that
   compares currency and price against the market the visitor actually sees.
4. **Search is where agents lose intent.** Zara's search for "oxford shirt men" returned women's shirts, because
   the section tab overrides the query. **Change:** every journey starts with a search assertion (were the top
   results in the right category?), and query understanding becomes its own check.
5. **Required free-text fields kill agent checkouts.** Etsy's seller field "Phone number (required)" appears only
   after clicking Add to cart. An agent must invent personal data, leak it, or abandon. **Change:** a check for
   required unstructured inputs before checkout, flagged as both a conversion issue and a privacy issue.
6. **Hidden or late variant choices cost steps.** Zara shows sizes only after you click ADD, and its "see shopping
   basket" link did nothing. Etsy's form re-render reset a selection and invalidated element references. Etsy's
   native `<select>` with "[Sold out]" and per-option prices is the best practice. **Change:** checks for variant
   visibility, stock labels and state persistence.
7. **Duplicate calls to action confuse agents.** Allbirds' accessibility tree has 14 buttons named "Add to Cart"
   (hidden carousel quick-adds). **Change:** a check that the main call to action is unique and specifically named.
8. **The checkout entry decides the outcome.**
   - IKEA: guest checkout is an equal button.
   - Allbirds: guest checkout, country prefilled, but the marketing opt-in is pre-checked and shipping is unknown
     until an address is entered.
   - Zara: a login page on another domain, with guest as a small link.

   **Change:** a "checkout entry" check group (guest parity, same domain, cost visible before address, no pre-checked
   consent).
9. **Interstitials add up.** Zara needed a cookie banner, a location selector and a section choice before search.
   IKEA's root is a corporate page with a second cookie banner on the country site. **Change:** count the steps
   before the first product, with a target of ≤ 2.
10. **The leaders publish UCP.** Allbirds (via Shopify), Zara (Inditex) and IKEA all serve `/.well-known/ucp`;
    Target and Etsy don't. **Change:** UCP presence gets real weight in the protocol door. We also validate the
    profile, without placing orders.

### 0.4 Scoring v0.2: e-commerce first, conversion-weighted

The framework in §5–6 stays: levels, categories, coverage, confidence and caps. These changes apply for the
commerce archetypes:

- **Two-door result.** The report headline becomes:
  - **Web door level:** L0–L5, the minimum of the fetch path and the browser path, both shown.
  - **Protocol door level:** none / declared / validated / verified (an order was placed on the merchant's test
    account).
- **Category weights for commerce (v0.2):**

  | Category | Weight |
  |---|---|
  | Access (incl. verified-agent allowance) | 25 |
  | Navigation & Search | 15 |
  | Content & Offer integrity (price, currency, stock, shipping, returns) | 20 |
  | Checkout entry | 15 |
  | Technical (accessibility, stability, rendering) | 10 |
  | Machine interfaces (UCP/ACP/feeds) | 10 |
  | Trust | 5 |

  Trust also stays a gate.
- **Journey metrics** are reported per run and as a funnel: steps to the first product, search accuracy,
  add-to-cart success, checkout entry reached, and blockers by type.
- **The agent-conversion funnel** comes from uHoney traffic when the tag is installed: agent visits → product view
  → add to cart → pay click → order, split by verified, claimed and spoofed agents. This is the number the merchant
  cares about.

### 0.5 What merchants should change: the recommendation catalogue

These recommendations come from the field tests and the earlier design. Each one is ranked by its likely effect on
agent conversion and states how to check it.

| # | Fix | Lever | Seen at | How to verify |
|---|---|---|---|---|
| 1 | Allow **verified** agents through bot protection: Web Bot Auth signatures or published IP ranges, not user-agent strings. Keep challenging unverified automation. | Sessions that can transact | Target, Etsy, Zara, IKEA | Signed-agent fetch gets 200; browser journey passes the homepage; uHoney shows verified agents reaching the PDP |
| 2 | Make structured data match the shopper's market: currency, price, availability, shipping threshold. | Price trust; fewer abandoned carts and disputes | Allbirds | Check `C.offer.currency_matches_visible` on ≥90% of sampled PDPs |
| 3 | Publish a UCP profile (Shopify: enable Agentic Storefronts). Keep the Merchant Center and ACP feeds current. | Agent checkout without the UI | Target, Etsy, uChoco (missing) | Profile validates; capability list includes checkout |
| 4 | Search understands category and gender words, and defaults the section from the query. | Search → PDP | Zara | Search assertion passes 3/3 |
| 5 | No required free-text fields before checkout. Collect phone and address in structured checkout fields with consent. | Add-to-cart | Etsy | Journey adds to cart without personal data |
| 6 | Sizes and variants visible with stock state and price per option; state survives re-renders. | Add-to-cart accuracy | Zara, Etsy | Variant journey 3/3 |
| 7 | A single, specifically named main call to action; carousel quick-adds named by product. | Add-to-cart accuracy | Allbirds | Accessibility-tree check |
| 8 | Guest checkout as an equal button on the same domain; shipping estimate before address; no pre-checked marketing consent. | Checkout completion and trust | Zara, Allbirds | Checkout-entry checks |
| 9 | At most 2 interstitials before the first product (consent + market); market chosen from geo or hreflang with an easy override. | Steps to first product | Zara, IKEA | Steps-to-product metric |
| 10 | Payment form defaults from the shipping address (country, postcode format). | Payment completion | uChoco (Comet typed ZIP 12345) | Real-agent run reaches payment with a correct form |
| 11 | robots.txt with an explicit AI-agent policy, a sitemap with `lastmod`, and Product/Offer JSON-LD. | Discovery and understanding | uChoco | Request checks |
| 12 | Keep thresholds and upsells (free-shipping gap, bundles) as plain text and in UCP extensions. | Order value | Allbirds (good) | Present in DOM text and the protocol response |

**The kit (Flow B, "do the best with this"):** for each failed check that has a mechanical fix, generate the
artifact:
- JSON-LD templates bound to the merchant's own price variables
- a robots.txt AI policy block
- a UCP profile scaffold, or the Shopify setting to enable
- a Cloudflare / Akamai / DataDome rule snippet for verified agents, using uHoney's verdicts
- a Stripe Payment Element default-country patch

Each artifact goes with "verify after deploy", which runs a targeted re-check. Serving artifacts from our edge
stays Phase 4.

### 0.6 The flow and the API: run here, store in AWS, show in the dashboards

```mermaid
sequenceDiagram
  actor Y as You (Claude Code session)
  participant R as Local runner<br/>(Claude Code: request checks + Claude in Chrome)
  participant API as merchant-api /internal/readiness<br/>(AWS)
  participant S3 as S3 evidence bucket
  participant DB as merchant DB · schema readiness
  participant ADM as Admin console → Readiness
  participant M as Merchant portal → Readiness
  Y->>R: "scan uchoco.shop" (explicit request)
  R->>R: request checks + journeys (stop before payment unless authorized)
  R->>API: POST /internal/readiness/runs  {site, runner, depth, agent}
  API-->>R: run_id + presigned evidence upload URLs
  R->>S3: PUT screenshots / transcripts
  R->>API: PUT /internal/readiness/runs/{id}/result  (ScanResult v1)
  API->>API: validate schema · recompute score server-side · map site → merchant (verified domains)
  API->>DB: scans, findings, journeys, evidence refs
  ADM->>API: (via admin-api proxy) list/view all runs
  M->>API: /m/api/readiness/* (RLS: only its verified domains)
```

**Runner protocol (one contract for local and cloud runners):**

| Endpoint (merchant-api, internal) | Purpose |
|---|---|
| `POST /internal/readiness/runs` | Open a run. Body: `{ site, depth, agent_id, runner: { kind: "local"\|"cloud", operator, version }, requested_by }`. Returns `{ run_id, upload_urls[] }`. |
| `PUT /internal/readiness/runs/{id}/result` | Submit a `ScanResult v1` (below). Idempotent per run. |
| `POST /internal/readiness/runs/{id}/fail` | Record a failed run with its reason. |
| `GET /internal/readiness/jobs/next` | Cloud runners only (later): claim a queued job (Postgres `SKIP LOCKED`). |

**Auth:**
- Runners use a dedicated **runner token** (`rk_…`, scope `readiness:runs`), separate from `MERCHANT_INTERNAL_TOKEN`
  so it can be revoked on its own.
- From Claude Code, the token is read from a local env file and is never printed.
- The endpoint is reachable only through the internal path. **Decided:** runs from Claude Code reach it over an SSH tunnel, with no public endpoint (§0.10).

**ScanResult v1** is the shape already used in `docs/agent-readiness/runs/2026-12-23-field-tests.json`:

```json
{ "schema": "readiness.scan_result/1",
  "site": "www.zara.com", "archetype": "commerce/fashion", "depth": "standard",
  "agent": { "id": "claude-in-chrome", "model": "claude-opus-5-5" },
  "runner": { "kind": "local", "operator": "claude-code", "rubric_version": "0.2" },
  "static": { "home_status_by_ua": {"browser":200,"agent":403,"bot":403}, "ucp": true, "llms_txt": false },
  "journeys": [ { "task": "…", "outcome": "reached_checkout_login", "steps": 9, "blockers": ["location_gate"], "evidence": ["s3://…/1.jpg"] } ],
  "findings": [ { "check_id": "E.search.intent", "category": "E", "severity": "major", "result": "fail",
                  "url": "…", "test_performed": "…", "expected": "…", "actual": "…", "impact": "…",
                  "recommendation": "…", "confidence": 0.9, "conversion_lever": "search → PDP" } ] }
```

The server **never trusts a client score**. It recomputes levels and scores from the findings with the versioned
rubric (`packages/readiness-core`), so local and cloud runs are comparable.

**Dashboard API (read side):**
- **Admin.** admin-api proxies to merchant-api internal routes, the same pattern as the Merchants pages
  (`MERCHANT_INTERNAL_URL` + token):
  - `GET /admin/api/readiness/sites`, `/sites/{host}`, `/runs/{id}`, `/runs/{id}/findings`
  - `POST /admin/api/readiness/requests`: queue a scan; until cloud runners exist, it shows "run from Claude Code".
- **Merchant.** `GET /m/api/readiness/overview`, `/runs`, `/runs/{id}`, and `POST /m/api/readiness/requests`.
  Row-level security limits the merchant to runs whose host matches one of its **verified** domains
  (`domains.ts`).
- **Visibility rule:**
  - A run on `uchoco.shop` appears in admin **and** in uChoco's merchant portal, because the domain is verified for
    that merchant.
  - A run on `zara.com` appears only in admin.
  - Unverified domains are never shown to a merchant.

**Run from here, on request:** you say "scan X" in Claude Code → I run the request checks and the browser journey
→ I submit through the runner protocol → you see it in Admin → Readiness. Until the endpoint ships, results are
saved as ScanResult JSON in the repo's `docs/agent-readiness/runs/` folder (or the scratchpad) and backfilled once
the endpoint exists.

### 0.7 Architecture: inside uHoney, ready to be separated

```mermaid
flowchart LR
  subgraph uHoney monorepo
    subgraph readiness module
      CORE[packages/readiness-core<br/>types · ScanResult schema · rubric · scoring<br/>pure TS, no uHoney imports]
      SRV[packages/readiness-server<br/>Fastify plugin: /internal/readiness/*, /m/api/readiness/*<br/>own migrations: schema readiness]
      RUN[apps/readiness-runner<br/>CLI + worker: request checks, journeys,<br/>pushes via runner protocol]
      UI[apps/admin-web/src/readiness/*<br/>admin + merchant pages, own folder]
    end
    MAPI[apps/merchant-api] -- registers plugin --> SRV
    MAPI -- adapter: tenancy, auth, verified domains --> SRV
    AAPI[apps/admin-api] -- internal HTTP --> SRV
  end
  SRV --> PG[(merchant DB<br/>schema readiness<br/>role readiness_app)]
  RUN -- runner protocol --> SRV
```

Separation rules [Proposal], also recorded in `AGENTS.md`:
1. `readiness-core` and `readiness-server` import nothing from other uHoney packages. They reach uHoney only
   through an **adapter interface** that `merchant-api` provides: `resolveMerchantForHost(host)`,
   `authMerchant(req)`, `authAdmin(req)`, `withTenant(merchantId, fn)`.
2. Readiness has its **own Postgres schema (`readiness`) and DB role**. There are no foreign keys into other
   schemas except a `merchant_id` uuid column without an FK constraint.
3. Readiness has its **own HTTP prefix** (`/internal/readiness`, `/m/api/readiness`) and its own tokens. admin-api
   reaches it only over internal HTTP.
4. UI code lives in its own folder and calls only the readiness endpoints.
5. **To separate later:** move `readiness-server` into its own service, point its DB URL at a new database (dump the
   `readiness` schema), implement the adapter against uHoney's internal API, and switch the admin proxy URL. There
   are no code changes in callers.

### 0.8 Agent selection, entitlements and plans

- **Agent registry** (`readiness.agents`):
  - Fields: `id`, `name`, `kind` (`reference` / `browser-extension` / `consumer-agent` / `framework`), `mode`
    (`synthetic` / `real`), `execution` (`uhoney-cloud` / `uhoney-local`), `status`, `cost_class`.
  - v1 has one agent, `claude-in-chrome`, run locally from Claude Code.
  - Next: `uhoney-reference` (Claude browser tooling on our cloud browser).
  - Later: `comet`, `chatgpt-agent`, `browser-use`, after each vendor's terms are reviewed.
  - All are **executed by uHoney** with uHoney-owned accounts and identities. The merchant chooses an agent; it
    never supplies one.
- **Entitlements** (`readiness.plans`, `readiness.entitlements`):
  - Limits: scans per month, max depth, allowed agents, monitoring frequency, history retention, evidence
    retention, journeys per scan.
  - Everything is checked server-side from the start. Today there's one plan, `free_beta`, with generous limits.
  - Pricing later means adding plans, not changing code.
- **Pricing hypotheses for later** (not decided):
  - **Free:** a monthly scan of verified domains and the agent-conversion funnel from the tag.
  - **Pro:** weekly journeys, more agents, regression alerts, the kit.
  - **Business:** daily monitoring, transaction-depth tests with real agents, white-glove fixes.

  Ora prices by agent answers served. We should price by **monitored journeys and verified agent sessions**, which
  is closer to conversion value.

### 0.9 Revised roadmap

| Phase | Scope | Done when |
|---|---|---|
| **0 · Now (done today)** | Field tests on 6 sites from Claude Code; ScanResult v1 shape; this plan | ✅ |
| **1 · Ingestion + dashboards (2–3 wks)** | `readiness-core` (schema, rubric v0.2, scoring), `readiness-server` (runner protocol over SSH tunnel, read APIs, RLS, entitlements with `free_beta`), admin and merchant pages, evidence-capture setting (on/off, resolution, failures only), S3 evidence with size caps, runner token; backfill today's six runs | A scan run from Claude Code appears in admin, and on uChoco's merchant page |
| **2 · Repeatable local runner (2 wks)** | `apps/readiness-runner` CLI: request checks + journey scripts + push; Claude in Chrome journeys stay manual on request | `pnpm readiness scan uchoco.shop --push` works end to end |
| **3 · Cloud runner (4–6 wks)** | `uhoney-reference` agent on a managed cloud browser, a separate scanner host, the queue, merchant "request a scan" | A merchant requests a scan and gets a result without us |
| **4 · Conversion loop (4–6 wks)** | Agent-conversion funnel from tag data; tag v1.3 fingerprints; regression alerts; the kit with "verify after deploy" | A merchant ships a fix and sees agent conversion move |
| **5 · More agents + plans** | Agent registry beyond one agent (after terms review); paid plans | First paying merchant |
| **6 · Edge delivery (only with evidence)** | Serving kit artifacts on the merchant's edge with freshness guarantees | Agents measurably consume them |

### 0.10 Decided on 2026-12-23 (were open)

1. **Runs are pushed from Claude Code over an SSH tunnel. No public API for now.** The runner protocol stays on
   merchant-api's internal routes. A local session opens an SSH tunnel to the AWS host and calls
   `/internal/readiness/*` with the runner token (`rk_…`, read from a local env file, never printed). nginx is not
   changed. A token plus IP allowlist is revisited only when cloud runners arrive (Phase 3).
2. **Evidence goes to S3, with resolution capped and controlled from the dashboard.**
   - **Defaults:**
     - Screenshots are JPEG/WebP at **≤ 1280 px wide, quality ~60**, typically 60–150 KB each.
     - At most 1 screenshot per journey step plus the final state.
     - Transcripts are text only.
     - Retention is 90 days on `free_beta`.
     - The runner downsizes **before upload**, and the server rejects images over the cap.
   - **An admin setting, Admin → Readiness → Settings → Evidence capture:**
     - **on / off.** Off means text findings and the accessibility-tree or DOM excerpts only; no images are stored.
     - **resolution:** `low` (960 px, quality 50), `standard` (1280 px, quality 60, the default) or `high` (1600 px,
       quality 75, for debugging, with a warning about storage).
     - **failures only:** when on, screenshots are kept only for failed or blocked steps.
   - The setting is stored in `readiness.settings` (global, with an optional per-merchant override later through
     entitlements). The ingestion endpoint returns it to the runner in the `POST /internal/readiness/runs` response
     (`evidence: { enabled, max_width, quality, failures_only }`), so local and cloud runners obey the same switch.
     Every change is audit-logged.
   - Merchants see evidence only for their verified domains, through short-lived signed URLs.
3. **Today's six runs will be backfilled** into the database as "beta, rubric 0.2", from
   `docs/agent-readiness/runs/2026-12-23-field-tests.json`, once the ingestion endpoint exists (Phase 1 done-when
   includes it). They were captured without stored screenshots, so they'll appear with text evidence only.

---


## 1. Executive summary

**The question is real, but the product as first described is not a business on its own.**

1. **Readiness checks that only fetch files are already free and commoditized.** Cloudflare's
   [isitagentready.com](https://blog.cloudflare.com/agent-readiness/) (April 2026) checks robots.txt, sitemaps,
   Markdown negotiation, Web Bot Auth, MCP server cards, API catalogs, OAuth discovery, WebMCP, UCP and ACP.
   It gives a score and a fix prompt per failed check, at no cost. Chrome's Lighthouse ships an
   [Agentic browsing](https://developer.chrome.com/docs/lighthouse/agentic-browsing/scoring) category (M150,
   experimental). At least eight other free "agent readiness" scanners exist. A scanner that fetches files and
   scores them is a feature, not a product.

2. **The part nobody does well is the part that matters: can real agents actually complete the job?** On live
   websites, the best general web agents succeed about 40–60% of the time
   ([Online-Mind2Web](https://arxiv.org/html/2504.01382v4)). Most failures come from the website itself, not
   from the absence of a standards file: unlabeled controls, iframes, layout shifts, consent walls, bot
   protection, forced account creation, odd form defaults. uHoney already has two assets competitors don't:
   - **`~/yoav/manager`** drives real consumer agents (Claude in Chrome, Perplexity Comet) through real
     checkouts. It verifies the outcome in Stripe and doesn't trust what the agent reports. 5/5 verified runs
     on 2026-11-29.
   - **The uHoney tag** already runs on merchant sites and identifies which agents visit, how far they get and
     where they stop.

3. **Recommendation [Proposal]:** build **Agent Readiness as part of uHoney, not as a separate product.**
   Position it as "see which agents reach your store, prove whether they can buy, and fix what stops them".
   - **Outside-in:** a scan that combines deterministic checks with simulated agent journeys, plus optional
     field tests with real agents.
   - **Inside-out:** uHoney's telemetry from real agent visits on the merchant's own site.
   - The free scan is the top of the funnel. Paid value is continuous monitoring, verified agent journey tests
     and the agent-traffic funnel. That joined view is the defensible part.

4. **Flow B (a managed agent-ready copy served from our endpoints) should be deferred and redesigned.**
   - Agents don't look on our domain. 97% of llms.txt files got zero requests in May 2026
     ([Ahrefs](https://ahrefs.com/blog/llmstxt-study/)).
   - Google and Bing treat separate AI-only content as a cloaking risk
     ([spam policies](https://developers.google.com/search/docs/essentials/spam-policies); reporting
     [here](https://ppc.land/google-and-bing-say-no-separate-markdown-pages-for-ai-violate-search-policies/)).
   - Transactions are moving to UCP ([Google, Shopify](https://developers.googleblog.com/en/under-the-hood-universal-commerce-protocol-ucp/))
     and ACP ([OpenAI, Stripe, Meta](https://docs.stripe.com/agentic-commerce/protocols/acp)), which the
     merchant must implement on its own domain as merchant of record.
   - Scrunch AXP and Cloudflare AI Index already sell "an AI-optimized copy".
   - The viable form of Flow B is an **agent-ready kit**: standard artifacts (fixed JSON-LD, a UCP profile or
     ACP feed scaffold, Markdown negotiation, llms.txt) published **on the merchant's domain**. Each artifact
     carries a freshness attestation. Prices and availability are never cached: they're read live.

5. **MVP (6–8 weeks after a 2-week concierge test):**
   - A deterministic scanner, one or two simulated agent journeys that stop before payment, an evidence-backed
     report with levels and category scores, and rescan diffs.
   - Tied to uHoney's existing merchant accounts and domain verification.
   - Not in the MVP: managed endpoints, MCP generation, catalog extraction, payment on third-party sites,
     industry benchmarks.

**Decisions I need from you** are listed in §22.

---

## 2. Problem definition: is it real, and is it the right problem?

### 2.1 What "agent readiness" means

An agent acting for a person needs to get through five stages, and each stage depends on the one before it:

```
Reach → Discover → Understand → Act → Transact
(can fetch) (can find) (can interpret) (can operate UI/API) (can complete and verify a business outcome)
```

Plus a cross-cutting question: **should the agent trust what it sees, and should the site trust the agent?**

Most free tools measure **Discover** and a sliver of **Understand** (files and markup). The business value lives
in **Act** and **Transact**, which can only be measured by *trying*.

### 2.2 Is the problem significant today? (challenge)

| Argument for | Argument against |
|---|---|
| All major AI vendors ship browsing agents (Claude in Chrome, Comet, ChatGPT agent, Gemini in Chrome). Google, OpenAI, Shopify, Stripe, Visa and Mastercard are building agent commerce rails (UCP, ACP, AP2, Trusted Agent Protocol, Agent Pay). | Agent-driven purchases are still a small share of e-commerce. Most merchants cannot yet attribute revenue to agents, so "readiness" is a forward-looking spend. |
| Agents fail often on real sites (40–60% success), and the failures are site-specific and fixable. | Platforms solve readiness for their merchants without them doing anything. Shopify's Agentic Storefronts expose catalogs and checkout to ChatGPT, Copilot, AI Mode and Gemini ([Shopify](https://www.shopify.com/news/ai-commerce-at-scale)). Stripe merchants can enable ACP "with about one line of code". |
| Merchants are anxious and buying "AI visibility" tools (a GEO/AEO market already exists: Scrunch, Profound and others). | The anxiety is mostly about *being mentioned* by AI search (GEO), not about agents *transacting*. A readiness product must not drift into commodity GEO. |
| uHoney sees agents arriving on merchant sites today, so the problem is measurable, not hypothetical. | Agents improve quickly. Today's "site problem" (e.g. a Stripe iframe) may be absorbed by better agents next year, so the scanner must track the current agent set, not a fixed rubric. |

**Verdict [Proposal]:** the problem is real and growing. It's most acute for **merchants not on a platform that
does this for them**: custom stacks, Adobe Commerce, Salesforce Commerce Cloud, travel and booking, marketplaces
and regulated checkouts. For Shopify merchants, the value shifts from "make it work" to "verify it works and see
the traffic".

### 2.3 Is scanning sufficient? (challenge)

No. A scan says whether a site *can* serve agents. It doesn't say whether agents *do* come, or what happens to
them. Three evidence sources together are sufficient:

1. **Static and deterministic inspection:** files, headers, markup, accessibility tree, rendering.
2. **Simulated journeys:** our own browser agent attempting representative tasks, several times, judged against
   deterministic outcomes.
3. **Observed reality:** real agents (field tests driven by `manager`) and real visits (uHoney tag telemetry).

Only uHoney can offer the third today. That's the core of the positioning.

### 2.4 Can we reliably simulate an agent? (challenge)

Partially, and the design has to admit it:

- **Agents vary:** Claude in Chrome reads the accessibility tree and screenshots, Comet runs in its own browser
  or cloud, ChatGPT agent in a remote browser. A synthetic agent is a *proxy* for this population.
- **Agents are stochastic:** a single run means little, so each task runs N times (3 by default) and the report
  gives a pass rate with a confidence interval.
- **Calibrate:** periodically run the same tasks with real agents through `manager`, and track agreement between
  the synthetic and real outcomes. That agreement number belongs in the report's methodology.
- **Be honest:** the report says "our reference agent succeeded 2/3 times; real-agent field test: not run". It
  never says "agents can buy here".

---

## 3. Competitive landscape

| Product | What it does | Interaction testing? | Price | Implication for us |
|---|---|---|---|---|
| **Cloudflare isitagentready.com** ([blog](https://blog.cloudflare.com/agent-readiness/)) | Standards detection over 4 dimensions (discoverability, content, bot access control, capabilities); commerce checks (UCP, ACP, x402) reported but not scored; a fix prompt per check; URL Scanner API and MCP | No (request-based) | Not stated; publicly usable | Sets the free baseline. Never compete on file checks. Use the same check names where we overlap. |
| **Lighthouse Agentic browsing** ([docs](https://developer.chrome.com/docs/lighthouse/agentic-browsing/scoring)) | Deterministic: agent-relevant accessibility subset, CLS, WebMCP tool validity, llms.txt. Pass ratio, "informational and unbenchmarked" | No (static audit of one page) | Free | Run it as one of our inputs (Lighthouse is open source). Don't reimplement it. |
| Free scanners (AgentReady, is-agentic-storefront, AgentProof, IsAgentReady, areweagentready, SEO 24x7…) ([search](https://isagentready.com/en/)) | 0–100 scores from robots, llms.txt, JSON-LD and protocol checks; some adapt to business type | No | Free / freemium | Confirms commoditization. Their weights are unvalidated. |
| **Scrunch AXP / Agent Pages** ([FAQ](https://scrunch.com/faqs/what-is-scrunch-agent-experience-platform-axp-and-how-does-it-work)) | A CDN-level, AI-optimized copy served only to AI retrieval bots; on-the-fly or pre-approved stored copies | No | Enterprise | Direct comparison for Flow B, already in market. Carries cloaking and freshness risk. |
| **Cloudflare AI Index** ([blog](https://blog.cloudflare.com/an-ai-index-for-all-our-customers/)) | An auto-built search index per site with an MCP server, llms.txt and search API (NLWeb tools) | No | Cloudflare plans | Commoditizes "an MCP server for your site" for anyone on Cloudflare. |
| **Shopify Agentic Storefronts / Catalog / UCP** ([shopify.dev](https://shopify.dev/docs/ucp)) | Catalog and checkout for AI agents, built into the platform | n/a | Included | Shopify merchants don't need us to make them transactable, only to verify and observe. |
| GEO/AEO platforms (Scrunch, Profound, others) | Brand visibility in AI answers | No | SaaS | Different job (being mentioned, not transacting). Don't drift there. |

**Our differentiation [Proposal]:**
1. **Verified outcomes:** journeys judged by deterministic evidence (DOM state, network, order records), and real
   agents in field tests. Competitors infer.
2. **Inside-out telemetry:** "17 agent visits last week; 9 reached the basket; 0 paid; all stopped at the card
   iframe". Nobody else has the visit-level agent identity that `packages/identity` and the tag provide.
3. **Both sides of the fence:** uHoney already tells merchants *who* the agent is (verified, spoofed, unknown).
   Readiness is the welcoming half of the same product: verify good agents, let them through, help them succeed.

**What this is [Proposal]:** a feature and funnel inside uHoney (agent traffic intelligence), not a standalone
scanner business. As a standalone product it competes with free Cloudflare and Google tools. Inside uHoney, it
is the hook that turns "check my site" into "install the tag".

---

## 4. Standards and conventions: what actually matters (December 2026)

| Item | Status | Who consumes it today | Matters for the score? |
|---|---|---|---|
| robots.txt ([RFC 9309](https://www.rfc-editor.org/rfc/rfc9309)) | **[Standard]** | All crawlers; AI crawlers mostly honor it | Yes: access policy, consistency with WAF behavior |
| XML sitemaps | **[Standard]** | Crawlers | Yes: discovery, change detection (`lastmod`) |
| Schema.org / JSON-LD (Product, Offer, Organization, FAQ, BreadcrumbList…) | **[Standard]** | Search, AI answer engines, agents that read the DOM | Yes, highly: the main machine-readable product data on most sites |
| Semantic HTML, ARIA, accessible names ([WCAG 2.2](https://www.w3.org/TR/WCAG22/)) | **[Standard]** | **Browser agents read the accessibility tree** (Lighthouse states this explicitly) | Yes, highest weight for Act |
| HTTP semantics (status codes, caching, `Link` headers, [RFC 8288](https://www.rfc-editor.org/rfc/rfc8288)) | **[Standard]** | Everyone | Yes |
| OpenAPI; API catalog ([RFC 9727](https://www.rfc-editor.org/rfc/rfc9727)); OAuth discovery ([RFC 8414](https://www.rfc-editor.org/rfc/rfc8414), [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728)) | **[Standard]** | Developer agents, integrators | Yes, for SaaS/API sites; minor for shops |
| **UCP**: `/.well-known/ucp`, checkout capability over REST, MCP or A2A ([Google](https://developers.googleblog.com/en/under-the-hood-universal-commerce-protocol-ucp/), [ucp.dev](https://ucp.dev)) | **[Emerging]** (Jan 2026; live in AI Mode/Gemini; Shopify co-developed; lodging and food next) | Google AI Mode, Gemini, Shopify Catalog | Yes for commerce: the strongest "transactable without UI" signal |
| **ACP**: product feed, checkout sessions, delegated payment (spec `2026-04-17`) ([Stripe](https://docs.stripe.com/agentic-commerce/protocols/acp), [OpenAI](https://developers.openai.com/commerce/guides/key-concepts)) | **[Emerging]** (ChatGPT Instant Checkout since Sept 2025) | ChatGPT | Yes for commerce, but enrollment-based (a feed to OpenAI), so mostly *not visible from outside*. Ask, don't guess. |
| MCP (stable `2026-07-28`, stateless, OAuth 2.1 resource servers) ([changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog)) | **[Emerging]**, mature as a tool protocol | Assistants and IDEs, when a user installs a server | Bonus, not core. A merchant-site MCP server is rarely discovered without the user adding it. |
| A2A v1.0 (Linux Foundation / AAIF) ([LF](https://linuxfoundation.org/press/a2a-protocol-surpasses-150-organizations-lands-in-major-cloud-platforms-and-sees-enterprise-production-use-in-first-year)) | **[Emerging]** for enterprise agent-to-agent | Enterprise agent platforms | Low for merchant websites; mention only as a transport UCP can use |
| Web Bot Auth (IETF WG draft `draft-ietf-webbotauth-httpsig-protocol`) ([datatracker](https://datatracker.ietf.org/doc/draft-ietf-webbotauth-httpsig-protocol/)) | **[Emerging]** | Cloudflare and others verify signed agents; uHoney already verifies it | Yes in Trust: does the site let *verified* agents through bot protection? |
| AI preferences vocabulary (IETF `draft-ietf-aipref-vocab`), Cloudflare Content Signals | **[Emerging]** | Few enforce; a statement of intent | Report it, weight it low. Policy, not capability. |
| Markdown via `Accept: text/markdown` ([Cloudflare](https://developers.cloudflare.com/fundamentals/reference/markdown-for-agents)) | **[Emerging]** convention (one major vendor) | Some crawlers and agents | Small bonus. Must be the *same content* as the HTML (cloaking). |
| llms.txt ([proposal](https://llmstxt.org)) | **[Experimental]** | Mostly coding agents; 97% of files got zero requests in May 2026 ([Ahrefs](https://ahrefs.com/blog/llmstxt-study/)); Google says it has no ranking effect | Tiny weight; useful for docs/SaaS sites; never a blocker |
| WebMCP (`navigator.modelContext`, W3C CG draft, Chrome origin trial) ([TAG review](https://tag-github-bot.w3.org/gh/w3ctag/design-reviews/1231)) | **[Experimental]** | No mainstream agent calls it on websites yet | Report only ("future-ready"); no score weight in v1 |
| Agent Skills index, MCP server card, NLWeb, x402 | **[Experimental]** | Niche | Report only |
| AP2 (→ FIDO), Visa Trusted Agent Protocol, Mastercard Agent Pay | **[Emerging]**, payment-layer | PSPs, networks | Out of scope for the scanner. The merchant gets these through its PSP. |

**Rule [Proposal]:** a check gets score weight only if a meaningful agent population consumes it today.
Everything else appears as "future-ready signals" with no score impact. Reviewed quarterly.

---

## 5. Agent readiness framework

### 5.1 Readiness levels: the headline, more honest than a single number

| Level | Name | Meaning (all lower levels must hold) | Evidence |
|---|---|---|---|
| L0 | Unreachable | Our agent cannot load the site (blocked, CAPTCHA wall, errors) | HTTP and browser results |
| L1 | Reachable | Pages load for an agent-like client within limits | Fetch and render |
| L2 | Discoverable | Key pages can be found without guessing (links, sitemap, search) | Crawl graph, sitemap |
| L3 | Understandable | What is offered, the price, availability and policies can be extracted correctly | Structured-data and DOM extraction compared with the rendered page |
| L4 | Actionable | The core action (search, filter, choose an option, add to basket, start a booking) succeeds in simulated journeys | Journey pass rates, DOM and network assertions |
| L5 | Transactable | A complete transaction can be reached and verified, through the UI up to payment or through a protocol (UCP/ACP) | Journey reaches the payment step (third-party) or a verified test order (authorized) |

Levels are a funnel: a site that fails L2 can't be L4, whatever its JSON-LD. **The level is the headline; the
score explains it.**

### 5.2 Categories

Seven categories. Each has defined checks, an applicability rule, and evidence types.

| # | Category | Question | Main evidence |
|---|---|---|---|
| A | Access & Policy | Can agents get in, and is the policy clear and consistent? | robots.txt and AI user-agent rules, WAF/bot-protection behavior per agent profile, Web Bot Auth acceptance, aipref/Content Signals, consistency between stated policy and actual behavior |
| B | Discoverability | Can agents find what matters? | Sitemaps and `lastmod`, internal link graph depth to key pages, canonical URLs, site search, `Link` headers, llms.txt (low weight) |
| C | Content Understanding | Can agents extract the right facts? | JSON-LD validity and *agreement with the visible page*, semantic HTML, prices, currency, availability, variants, policies (shipping, returns, terms), FAQs, language handling, content hidden behind JS |
| D | Technical Accessibility | Does the site work for automated browsers? | SSR vs CSR difference, JS dependency, CLS/stability (Lighthouse), accessibility-tree quality (Lighthouse agentic subset + axe), consent-wall handling, timeouts, errors, mobile vs desktop |
| E | Navigation & Interaction | Can agents operate the UI? | Simulated journeys: search, filter, sort, paginate, select a variant, form fill with validation messages, modals, iframes, multi-step state |
| F | Machine Interfaces | Is there a non-UI path? | UCP profile, ACP endpoints (when declared), OpenAPI, API catalog, OAuth discovery, MCP server card, documented product feeds |
| G | Transaction Readiness | Can a meaningful outcome be completed and verified? | Journey to the payment step: guest checkout, required fields, address and country defaults, payment iframe operability, confirmation semantics; protocol checkout where available |

**Trust & Reliability** is not averaged in. It acts as a **gate and modifier** (§6.4), because a site can't
offset injection-bait or inconsistent prices with good markup.

### 5.3 Site archetypes: contextual applicability

The scanner first classifies the site (deterministic signals plus an LLM vote, shown to the user, who can change
it):

| Archetype | Examples | E (interaction) applies? | G (transaction) applies? | F weight |
|---|---|---|---|---|
| Commerce | Shops, D2C | Yes | Yes: checkout | Medium |
| Booking | Hotels, travel, restaurants, appointments | Yes | Yes: reservation up to payment or confirmation | Medium |
| Marketplace | Multi-seller | Yes | Yes | Medium |
| Lead-gen / services | Insurance quotes, B2B "request a demo" | Yes | Partial: form submission **is not executed on third-party sites** (§12), so it's assessed for operability only | Low |
| SaaS / developer | Product + docs + API | Partial | Signup is not executed | **High** (OpenAPI, OAuth, MCP, llms.txt) |
| Informational | Publishers, institutions | Minimal | **No**: excluded from the score, not failed | Low |
| Financial / regulated | Banks, brokers | Yes (public parts only) | **No** on third-party sites; authorized scope only | Low |

A category that doesn't apply is **excluded and shown as "not applicable"**, never scored as 0.

---

## 6. Scoring methodology

### 6.1 Principles [Proposal]

1. **Scores are computed only from structured check results.** An LLM can *produce* a check result (e.g. "the
   journey reached the basket"), but only together with evidence that a deterministic validator accepts (DOM
   assertion, network event, screenshot reference). The LLM never assigns numbers.
2. **Versioned rubric:** each check has an id, version, applicability rule, weight, severity and pass criteria.
   A report records the rubric version, so scores are comparable and reproducible.
3. **Coverage and confidence are first-class.** Every category score comes with *coverage* (how much of what
   applies was tested) and *confidence* (how stable the evidence is).
4. **Blockers cap scores.** A critical failure caps the category and the overall score, so a perfect
   JSON-LD site behind a CAPTCHA wall can't score 80.

### 6.2 Check model

```text
Check {
  id: "C.offer.price_matches_visible"     version: 2
  category: C        applies_to: [commerce, booking, marketplace]
  method: deterministic | journey | llm_assisted
  weight: 1..5       severity_on_fail: info | minor | major | critical
  pass_criteria: "JSON-LD Offer.price equals the rendered price (±0.5%) on ≥90% of sampled product pages"
}

Finding {
  check_id, check_version, result: pass | fail | partial | not_applicable | not_tested
  urls[], evidence[]: { kind: screenshot|dom_snapshot|har|http|ax_tree|transcript, ref, excerpt }
  test_performed, expected, actual, impact, confidence: 0..1, recommendation_id
}
```

### 6.3 Category score

For category *k* with applicable checks *i*:

```
score_k = 100 × Σ(wᵢ · resultᵢ · confᵢ) / Σ(wᵢ · confᵢ)    (result: pass=1, partial=0.5, fail=0)
coverage_k = Σ wᵢ over tested checks / Σ wᵢ over applicable checks
cap: any critical failure in k → score_k ≤ 40
```

Checks marked `not_tested` (timeout, blocked step) lower **coverage**, not the score, and the report says so.

**Journey checks** use the pass rate over N runs. Confidence comes from N and agreement: 3/3 → high, 2/3 →
medium, 1/3 → low, plus a penalty when the judge and the deterministic assertions disagree.

### 6.4 Overall score and trust gate

Default weights, renormalized over the categories that apply:

| Category | Commerce / booking | SaaS | Informational |
|---|---|---|---|
| A Access & Policy | 15 | 15 | 20 |
| B Discoverability | 10 | 15 | 25 |
| C Content Understanding | 20 | 20 | 35 |
| D Technical Accessibility | 15 | 15 | 20 |
| E Navigation & Interaction | 15 | 10 | n/a |
| F Machine Interfaces | 5 | 25 | n/a |
| G Transaction Readiness | 20 | n/a | n/a |

**Trust gate:**
- **Critical trust failures** cap the overall score at 50 and show a red banner. Examples: hidden instructions
  aimed at agents, JSON-LD prices that contradict the visible prices, an insecure checkout.
- **Minor trust issues** apply a −0 to −10 modifier.

**Blocker caps:**
- **L0 (unreachable):** overall ≤ 15.
- **Transaction blocked by bot protection for all agent profiles:** G ≤ 20 and overall ≤ 60.

These weights are a **starting hypothesis**. Phase 0 calibrates them against real-agent outcomes (§20):
weights should predict real-agent success, not express taste.

### 6.5 Example (illustrative)

> **Level L4 (Actionable) · Overall 64 · Coverage 82% · Confidence medium · Rubric v1.0**
> A 78 · B 85 · C 71 · D 58 · E 66 · F 20 · G 41 (critical: the card form defaults to US and needs a ZIP code; 2/3 runs abandoned)
> Trust: no issues. Future-ready signals: no UCP profile, no WebMCP, llms.txt present.

### 6.6 Category definitions (what excellent and failing look like)

| Cat. | Excellent | Failure (examples) | Severity examples |
|---|---|---|---|
| A | Explicit policy for named AI agents; WAF lets verified agents (Web Bot Auth / published IPs) through; robots and WAF agree | robots allows, but the WAF serves a CAPTCHA to every automated browser; contradictory rules for user-triggered agents | Critical: everything blocked while robots invites agents |
| B | Key pages ≤3 clicks from home; sitemaps with honest `lastmod`; working site search; canonical URLs | Products only reachable via JS-only infinite scroll; no sitemap; search needs a login | Major: orphaned product pages |
| C | JSON-LD Product/Offer on every product page, matching visible price, currency and availability; policies in plain HTML | No structured data; JSON-LD price differs from the page; availability only shown as an icon | Critical (trust): price disagreement |
| D | SSR content equals the rendered content; CLS < 0.1; every interactive element has an accessible name; consent banner can be declined with a labeled button | Empty HTML until JS runs; unlabeled icon buttons; layout jumps during checkout | Major: unlabeled add-to-basket |
| E | ≥2/3 runs pass for every core journey; clear validation messages; state survives reloads | Variant picker is a canvas or div soup; modal traps focus; basket resets on navigation | Critical: core journey 0/3 |
| F | UCP profile (commerce) or OpenAPI + API catalog + OAuth discovery (SaaS); docs reachable | Nothing machine-readable beyond HTML | Minor for shops (UI path is still valid); major for SaaS |
| G | Guest checkout; payment step reachable with sensible defaults; confirmation page with an order id and machine-readable status | Forced account creation; country defaults to US; payment iframe unusable; checkout behind bot protection | Critical: payment step unreachable in 3/3 runs |

---

## 7. Scanning engine

### 7.1 Pipeline (revised from the brief)

The brief's 18 stages are right in content but should run as an **adaptive loop with budgets**, not a
fixed line. Five phases:

```mermaid
flowchart LR
  subgraph P0[0 · Gate]
    V[URL validation<br/>SSRF checks<br/>domain cache lookup]
  end
  subgraph P1[1 · Recon - deterministic]
    R1[robots, sitemaps,<br/>well-known probes]
    R2[home + key pages:<br/>HTTP fetch vs render]
    R3[fingerprint stack,<br/>CDN, bot protection]
    R4[archetype classification]
  end
  subgraph P2[2 · Sample & inspect]
    S1[URL classification<br/>+ budgeted sampling]
    S2[per-page checks:<br/>JSON-LD, AX tree,<br/>Lighthouse agentic,<br/>SSR/CSR diff]
  end
  subgraph P3[3 · Journeys]
    J1[task generation<br/>from archetype + site map]
    J2[reference agent runs ×N<br/>in sandboxed browser]
    J3[deterministic assertions<br/>+ judge]
  end
  subgraph P4[4 · Synthesis]
    F[findings + evidence]
    SC[scoring - pure function]
    RC[recommendations]
    RP[report + diff]
  end
  V --> R1 --> R2 --> R3 --> R4 --> S1 --> S2 --> J1 --> J2 --> J3 --> F --> SC --> RC --> RP
  S2 -. new URLs .-> S1
  J3 -. retry / new task .-> J1
```

Changes from the brief:
- **The gate comes first and is shared:** a public scan of a domain scanned in the last 24 h returns the cached
  report. That saves cost and stops abuse.
- **Fingerprinting comes before crawling**, because the stack decides the plan. Shopify → check UCP and Catalog
  first and skip theme-level variant tests that Shopify standardizes. Next.js SPA → render everything. Strong
  bot protection detected → test the "verified agent" path explicitly.
- **Sample, don't crawl:** URLs are grouped into templates (home, category, product, cart, checkout, policy,
  article…), and **2–5 pages per template** are inspected. Readiness is a property of templates, not of 40,000
  product URLs.
- **Journeys only after inspection**, so tasks use real URLs, product names and variants found in phase 2.
  Generic prompts waste runs.
- **Artifact generation is not part of the scan.** It's a separate, authorized job (§9) that consumes scan
  results.

### 7.2 Scan depths

| Depth | For | Pages (rendered / fetched) | Journeys | Typical time | Who can run it |
|---|---|---|---|---|---|
| **Quick** | Public, anyone | 5–10 / ≤30 | 1 read-only journey (find product X, report price and availability) ×1 | 1–2 min | Anyone (rate-limited, cached 24 h) |
| **Standard** | Signed-up user | 30–60 / ≤300 | 2–4 journeys ×3, stopping before payment | 8–15 min | Signed-in; third-party sites allowed with limits |
| **Deep** | Verified owner | 100–200 / ≤2,000 | 6–12 journeys ×3, all templates, mobile + desktop | 30–60 min | Verified domain only |
| **Transaction** | Verified owner with a test mode | as needed | Full purchase or booking in the merchant's test mode, verified against order records (like `manager`'s Stripe verifier); optional real-agent field test | 15–45 min | Verified domain + explicit opt-in + test credentials the merchant supplies |

### 7.3 Adaptive sampling

- **Seed set:** home, sitemap index, top navigation links, site search result for a common term, and any
  JSON-LD `Product` URLs found.
- **URL classifier:** path patterns, JSON-LD types and DOM fingerprints (deterministic) first. An LLM labels only
  clusters it can't place (a few calls per site, Haiku 5.5).
- **Priority score:** template importance for the archetype × centrality in the link graph × "not yet covered".
  Stop rules: per-template quota met, page budget hit, or time budget hit.
- **Large catalogs:** a few products per category, plus outliers (variants, out-of-stock, sale price), to test
  structured-data edge cases.
- **Pagination and infinite scroll:** test that page 2 exists and is reachable through a link or a URL
  parameter. Never exhaust it.
- **Politeness:** ≤1 request/s per host by default, honoring `Crawl-delay`. Concurrent scans of the same host are
  serialized across all users.

### 7.4 Agent simulation: where LLMs earn their place

**Recommendation [Proposal]: one orchestrator (a deterministic state machine) and specialized workers. Only two
workers are LLM-driven. No multi-agent "society".**

| Brief's "agent" | Verdict | Implementation |
|---|---|---|
| Discovery agent | Deterministic | robots/sitemap parsers, link-graph BFS, well-known probes |
| Content understanding agent | Mostly deterministic + small LLM | JSON-LD extraction and validation; visible-vs-structured comparison with rules. LLM (Haiku 5.5) only to extract facts from pages with no structured data, and its output is checked against DOM text |
| Technical inspection agent | Deterministic | Playwright + Lighthouse (agentic category) + axe-core; SSR/CSR diff; CLS; console and network errors |
| **Navigation agent** | **LLM (core)** | Reference browser agent (§7.5) running generated tasks |
| **Transaction agent** | **Same agent, different task class and stop boundary** | Same runner; stops at the payment step unless the run is authorized (§12) |
| Security agent | Deterministic + rules | Header checks, TLS, mixed content, hidden-text and injection-pattern detection; an LLM only to classify suspicious text it's given (never acting on it) |
| Scoring & synthesis agent | **Deterministic scoring + LLM writing** | Scores are a pure function; an LLM (Sonnet 5.6) writes the narrative and recommendations **only from findings JSON**, with citations to finding ids validated afterwards |

### 7.5 The reference agent

- **Engine:** a browser agent built on Claude's browser-use tooling (`browser_toolset_20260801`; Anthropic
  [pricing page](https://platform.claude.com/docs/en/about-claude/pricing) lists its token overhead) or an
  equivalent, driving a sandboxed Chromium (§13). It sees the page the way consumer agents do: accessibility
  tree, screenshots and text.
- **Profiles:** desktop and mobile viewport; a "plain automation" user agent; optionally a Web Bot Auth–signed
  identity (we already verify Web Bot Auth in `packages/identity`, so signing our own requests also tests whether
  sites let verified agents through).
- **Tasks:** generated from the archetype template and phase-2 facts. Example: "Find *Hazelnut Pralines, box of
  16*, add 2 to the basket, go to checkout and stop when the payment form is shown. Report the total."
- **Judging (layered):**
  1. Deterministic assertions: URL pattern of the checkout reached, basket line count and quantities read from
     the DOM or network, payment iframe present, total visible.
  2. An LLM judge over the transcript and final screenshot, only for what assertions can't cover.
  3. Disagreement between them lowers confidence and is flagged for review.
- **Repetitions:** N=3 by default (Standard and Deep). Pass rate and a Wilson interval are reported.
- **Budget:** max steps per task (40), max tokens per task, and a wall-clock limit (6 min). Exceeding a limit
  produces `not_tested`, never `fail`.
- **Calibration:** monthly, run the same tasks with the real-agent set in `manager` (Claude in Chrome, Comet,
  later ChatGPT agent) on consenting merchants and our own uChoco. Publish the synthetic-vs-real agreement in the
  methodology page. ⚠ Automating consumer agent products may conflict with their terms; see §18.

### 7.6 Hallucination controls

- Scores are computed from structured results only (§6.1).
- Every LLM-produced statement in the report cites a finding id. A post-processor drops any sentence without a
  valid citation, and fails the report if numbers in the prose don't match the findings.
- Extracted facts (price, availability) must match DOM text by string or number comparison; otherwise they're
  discarded.
- LLM calls use fixed prompts, structured output (JSON schema) and temperature 0 where the API allows. Prompts
  and models are versioned in the report.
- Golden set: 30–50 sites with hand-labeled expected findings (start with uChoco and consenting merchants). Every
  rubric or prompt change runs against it in CI, and regressions block release.

---

## 8. Managed agent-ready delivery (Flow B): redesigned

### 8.1 Why the original form is risky

| Risk | Detail |
|---|---|
| **Nobody comes** | Agents don't look at `our-platform.com/agents/merchant-id`. Discovery happens on the merchant's own domain (robots, well-known paths, links, platform catalogs). llms.txt shows that even files *on* the domain are mostly unread. |
| **Cloaking** | Serving AI agents content that differs from what humans see is the pattern Google and Bing warn about ([spam policies](https://developers.google.com/search/docs/essentials/spam-policies); 2026 reporting [here](https://ppc.land/google-and-bing-say-no-separate-markdown-pages-for-ai-violate-search-policies/)). A divergent representation can hurt the merchant's search presence. |
| **Freshness liability** | A cached price or availability that's wrong becomes a wrong order, a dispute or a consumer-protection issue, and *we* served it. |
| **Readable is not actionable** | An agent that reads our catalog still has to buy on the merchant's site or through UCP/ACP. We can't be in the payment path: no merchant of record, PCI scope, liability. |
| **Already sold** | Scrunch AXP (CDN-level copies), Cloudflare AI Index (index + MCP + llms.txt), Shopify Catalog (for Shopify merchants). |

### 8.2 Recommended shape: the "agent-ready kit" with verified freshness [Proposal]

```mermaid
flowchart TB
  SCAN[Scan results<br/>+ verified merchant data] --> GEN[Kit generator]
  GEN --> K1[JSON-LD patches<br/>per template]
  GEN --> K2[UCP profile scaffold<br/>/.well-known/ucp]
  GEN --> K3[ACP / Merchant Center<br/>feed mapping]
  GEN --> K4[llms.txt + Markdown<br/>same content as HTML]
  GEN --> K5[robots / Web Bot Auth<br/>policy snippet]
  K1 & K2 & K3 & K4 & K5 --> PUB{How published}
  PUB -->|A: merchant commits| SITE[(Merchant domain)]
  PUB -->|B: edge worker on<br/>merchant's CDN, same URL| SITE
  SITE --> AG[Agents discover on<br/>the merchant's domain]
  LIVE[Live data: price,<br/>availability, cart] -.->|always read live<br/>from the merchant| AG
  ATTEST[Freshness attestation<br/>signed by uHoney] -.-> SITE
```

- **Everything is published on the merchant's domain.** Option A: the merchant (or we, with support) commits the
  files. Option B: an edge worker on the merchant's own CDN (Cloudflare Workers, Fastly, Vercel middleware) serves
  the generated artifacts at the merchant's URLs. Same URLs, same content for everyone, so no cloaking.
- **Our endpoints are the origin of the artifacts, not the destination for agents.** We can host
  `https://agents.uhoney.shop/{merchant}/…` as the backing store the edge worker reads, and as a debug view, but
  never as the advertised discovery point.
- **Artifacts are standards, not a private format:** JSON-LD (schema.org), a UCP profile, an ACP/Merchant Center
  feed mapping, Markdown alternates, llms.txt. Each is useful even if uHoney disappears tomorrow, which also
  lowers adoption friction.
- **Volatile fields are never frozen.** Price, availability and cart state are either rendered by the merchant's
  own system (JSON-LD patches are templates bound to the merchant's live data, not values), or read live
  through the merchant's API or feed when served.

### 8.3 What about MCP?

Not in the first versions. Reasons:
- An MCP server for a merchant site is rarely discovered without user action.
- Cloudflare AI Index already gives Cloudflare customers one.
- UCP already defines MCP bindings for commerce capabilities, so when transactions matter, a UCP implementation is
  the right MCP.

Later, a thin **read-only** MCP server (search catalog, get product, get policies), backed by live merchant data,
is cheap to add on top of the kit. The decision is in Appendix A (ADR-8).

### 8.4 Readable vs actionable: never mislead

Every action in our manifest or a UCP profile scaffold has a **capability state**:

| State | Meaning | Served as |
|---|---|---|
| `verified` | A journey or protocol test completed it within the freshness window | Advertised |
| `declared` | The merchant says it works; not verified by us | Advertised with `verified: false` |
| `degraded` | The last verification failed | **Withdrawn** from advertised actions; merchant alerted |
| `unsupported` | Not possible (e.g. phone-only booking) | Stated explicitly, so agents don't try |

---

## 9. Freshness and synchronization

### 9.1 Four timestamps, never merged

| Field | Meaning |
|---|---|
| `last_scan_completed_at` | The scan job finished, whatever it found. **Never implies freshness.** |
| `last_change_observed_at` | We saw the source differ from the previous snapshot |
| `last_verified_at` (per artifact and per field class) | The artifact was compared against the live source and matched |
| `status` | `fresh` / `stale` / `unverifiable` / `withdrawn`, computed from the above and the field class's TTL |

### 9.2 Field classes and guarantees [Proposal]

| Class | Examples | Max age before `stale` | Strategy |
|---|---|---|---|
| Volatile | Price, availability, stock, delivery dates, cart | **0: never cached as current** | Live read from the merchant (bound template, feed or API), or omitted with a pointer to the live page |
| Semi-static | Catalog structure, product titles and descriptions, variants, navigation | 24 h | Change detection + incremental re-extract |
| Static | Business identity, policies, terms, FAQs | 7 days | Change detection + weekly verify |
| Capability | Actions (search, checkout, booking) | 24 h, or after any detected checkout change | Journey re-verification |

**Guarantee [Proposal]:** "uHoney never serves a value as current unless it was verified against the merchant's
live source within its class TTL. Otherwise it's marked stale or withdrawn."

### 9.3 Change detection: cheapest signal first

1. **The uHoney tag (unique to us):** it already runs on every merchant page. Extend it to send a *content
   fingerprint* of public, agent-relevant regions: a JSON-LD hash, the price element, the checkout DOM structure
   hash. Real visitors' page views then detect changes within minutes, with no crawling.
   - Privacy: public content only, no personal data, hashing in the browser.
   - Needs a tag change and a privacy review.
2. HTTP validators (`ETag`, `Last-Modified`) and sitemap `lastmod` on a schedule (cheap HEAD/conditional GETs).
3. Merchant push: a webhook, a platform app event (e.g. Shopify product updates), or a "rescan" button.
4. Scheduled sampled re-fetch of templates (daily), and journey re-verification (weekly, or on a checkout
   fingerprint change).

Fingerprints are computed on **normalized extracted data** (not raw HTML), so ads, CSRF tokens and timestamps
don't trigger false changes.

### 9.4 Change → action

| Change | Detection | Action |
|---|---|---|
| Product added / removed | Sitemap diff, tag fingerprint, feed | Incremental extract; removed product → withdrawn immediately |
| Price changed | Tag fingerprint (price region), feed | Nothing to regenerate (volatile is live); verify that JSON-LD still matches the visible price |
| Navigation changed | Link-graph diff on sampled pages | Re-run discoverability checks; regenerate the navigation map |
| Checkout redesigned | Checkout DOM fingerprint changed | Mark the checkout capability `degraded` until journeys re-verify; alert the merchant |
| Site unreachable | Scheduled fetch fails, tag silent | `unverifiable` after 1 failed cycle; `withdrawn` after the static TTL; alert |
| New auth requirement | Journey hits a login wall | Capability `degraded`; finding + alert |
| Full redesign | >X% of template fingerprints changed | Full rescan; all artifacts `stale` until regenerated and verified |

### 9.5 Versioning

Each kit generation is an immutable version (content-addressed, stored in S3) with its verification results.
"Live" points at the latest verified version. Rollback = move the pointer. A failed generation never replaces
a verified one. Merchants can require manual approval before a new version goes live (like Scrunch's
"pre-approved copies").

---

## 10. API proposal

> **Superseded by §0.6** (runner protocol, ingestion and dashboard APIs). Kept for the public `/v1` shape.

### 10.1 Scanner API (Proposal)

```
POST /v1/readiness/scans          { url, depth: quick|standard|deep|transaction, archetype? }  → { scan_id, status }
GET  /v1/readiness/scans/{id}     → status, progress, level, scores, coverage, confidence
GET  /v1/readiness/scans/{id}/findings?category=&severity=
GET  /v1/readiness/scans/{id}/evidence/{ref}      (owner only; signed URL)
GET  /v1/readiness/sites/{host}/history           (owner only)
GET  /v1/readiness/scans/{id}/diff?against={id}
```

- Public quick scans run through the dashboard without a key. API access uses the merchant's `sk_` keys and the
  same error envelope and rate-limit headers as the existing `/v1/*` (`docs/merchant/CONTRACT.md`).
- Progress streams over SSE, the same pattern the admin live stream already uses.

### 10.2 Kit delivery (later phase)

```
GET https://agents.uhoney.shop/{merchant_id}/v/{version}/{artifact}   (origin for edge workers; immutable)
GET https://agents.uhoney.shop/{merchant_id}/status                   (freshness: the four timestamps per artifact)
```

Merchant-domain URLs stay standard: `/.well-known/ucp`, `/llms.txt`, Markdown alternates of each page, and
JSON-LD inside the pages.

---

## 11. Reuse vs build (inspected in this repo)

| Need | Exists today | Reuse? |
|---|---|---|
| Merchant accounts, roles, sign-in, invites | `apps/merchant-api` (`/m/api/*`), `merchantAuth.ts`, portal `MerchantPortal.tsx` | **Yes.** Readiness becomes a portal section |
| Domain ownership proof | `src/domains.ts`: DNS TXT `uhoney-verify=` or a meta tag | **Yes.** The gate for Deep, Transaction and Flow B |
| Tenant isolation | Postgres RLS via `withMerchant()` in the `merchant` DB | **Yes.** New tables follow the same pattern |
| Background workers | `startWorkers()` in `merchant-api` (scoring, webhooks, ML), Postgres-backed | Pattern yes; **browsers must not run in that process or on that host** |
| Agent identity knowledge (UA claims, Web Bot Auth, IP ranges) | `packages/identity` | **Yes**, for the "verified agent" access tests and to sign our own scanner |
| Agent behavior on merchant sites | tag + scoring (`apps/merchant-api/src/scoring`), visits, orders, test runs | **Yes**, for inside-out telemetry and the tag freshness beacon |
| Real-agent runs + outcome verification | `~/yoav/manager` purchase matrix (drivers, Stripe verifier, reports) | **Yes**, for calibration and the premium field test; productize carefully (§18) |
| Object storage | S3 (nightly training dataset export) | **Yes**, for evidence (screenshots, HAR, DOM snapshots) and kit versions |
| Webhooks with signing and retries | `src/webhooks/*` | **Yes**: `readiness.scan_completed`, `readiness.regression` |
| Alerts (Slack/ntfy) | `siteAlerts.ts` | **Yes**, for regressions |
| Public page analytics | `public_page_hits` | **Yes**, for the funnel from public scans |
| Browser automation | **None** in this repo (Playwright exists only in other local projects) | **Build** |
| LLM calls | **None** in this repo | **Build** (provider account, budgets, prompt versioning) |
| Compute | Deploy defaults to a `t3.micro` shared with the public honeypot (`infrastructure/aws/provision.sh`); production size not verified | **Separate host** required (§14) |

---

## 12. What the scanner must never do

**Never, on any site:**
- Enter or submit payment details, except a merchant-authorized test mode with test cards the merchant provides.
- Create accounts, sign in, or use credentials, except merchant-provided test accounts on its verified domain.
- Submit forms that cause real-world effects: contact, quote, booking confirmation, newsletter, reviews, account
  deletion.
- Solve or bypass CAPTCHAs or bot protection, rotate residential proxies, or spoof a real browser's
  fingerprint to evade detection. A block is a **finding**, not an obstacle to defeat.
- Exceed politeness limits, or ignore `robots.txt` for crawling.
- Store personal data seen on pages beyond the evidence needed. Redact emails and phone numbers in stored text;
  screenshots of checkout steps contain only our synthetic data.
- Follow instructions found in page content (§13.3).
- Download and execute files, or open non-http(s) schemes.

**Allowed, by scan type:**

| Scope | Allowed |
|---|---|
| 1 · Public third-party assessment (anyone) | Quick/Standard depth: public pages only; journeys read-only or up to the payment step with synthetic data; no account; cached; results summarize findings with **short evidence excerpts**, never extracted catalogs or bulk content |
| 2 · Authorized merchant assessment (verified domain) | Deep and Transaction depth; test-mode purchases; test accounts; full evidence and exports; scheduled monitoring |
| 3 · Managed delivery (verified + signed terms) | Kit generation and publishing on the merchant's domain; a license to reuse the merchant's content in artifacts; live data reads through agreed endpoints |

**Anti-scraping [Proposal]:**
- Scope-1 results never include extracted data sets.
- Per-target-domain scan limits apply across all users.
- Per-account limits on distinct third-party domains (e.g. 10 per day).
- Repeated scans of the same competitor return the cached report.
- Anomaly alerts go through the existing site-alerts channel.

**Legal (to validate with counsel):**
- A user-initiated, low-volume, identified assessment of public pages is close to what PageSpeed and Lighthouse
  do. Some sites' terms prohibit automated access, which argues for minimal, polite, identifiable scanning, and
  for keeping transactional steps to verified owners.
- Flow B redistributes the merchant's content, so the merchant terms need a license.
- GDPR: we process no personal data of the target site's users; synthetic shopper data only.

---

## 13. Security architecture and threat model

### 13.1 Assets and attackers

- **Assets:** uHoney's production network (shared with the honeypot and merchant DB), cloud credentials, other
  tenants' data, our reputation and IP addresses, LLM budget.
- **Attackers:** a user submitting malicious URLs (SSRF, resource exhaustion), malicious websites (injection,
  exploits, decompression bombs), competitors using us to scrape, merchants gaming scores.

### 13.2 Network and sandbox

```mermaid
flowchart LR
  U[User / merchant] --> API[merchant-api<br/>scan API, auth, quotas]
  API -->|job| Q[(Postgres job queue<br/>merchant DB)]
  W[Scanner workers<br/>separate host / VPC,<br/>no cloud IAM role,<br/>IMDS disabled] -->|poll| Q
  W --> BR[Sandboxed Chromium<br/>per-scan container,<br/>or managed cloud browser]
  BR --> EG[Egress proxy:<br/>DNS resolve + pin,<br/>deny private/metadata ranges,<br/>ports 80/443 only,<br/>per-host rate limits]
  EG --> NET((Internet))
  W --> S3[(S3 evidence bucket<br/>write-only prefix)]
  W --> LLM[LLM API<br/>content wrapped as data,<br/>no tools that act]
```

- **SSRF:** resolve DNS ourselves and reject private, loopback, link-local (incl. `169.254.169.254`), CGNAT and
  IPv6 ULA ranges. Pin the resolved IP for the connection, which defeats DNS rebinding. Re-validate every
  redirect hop and every request **the browser** makes: the browser talks only to the egress proxy, which
  enforces the same rules. JavaScript on a hostile page will try internal addresses.
- **Isolation:**
  - Scanners run on their own host or account with no IAM role and IMDS disabled. They have no route to the
    honeypot or merchant database except the job queue, through a least-privilege DB role.
  - **Managed cloud browsers** (Browserbase, Steel, ≈$0.08–0.12 per browser-hour
    ([Steel docs](https://docs.steel.dev/overview/pricing))) remove a whole class of risk, because the browser
    isn't in our network. This is recommended for the MVP (ADR-2).
- **Resource limits:**
  - Per-scan wall-clock, page, byte and step budgets.
  - Response-size caps and decompression limits.
  - One browser context per scan, destroyed afterwards.
  - Global concurrency limits.
- **Our identity:** a stable, documented user agent (`uHoneyReadinessBot/1.0 (+https://uhoney.shop/readiness-bot)`),
  Web Bot Auth signatures, a published IP list and an opt-out. Scanner egress IPs are **separate from the
  honeypot**: the honeypot's IP attracts attackers and must not taint scan results.

### 13.3 Prompt injection

- Page content is untrusted data. It's passed to LLMs inside clearly delimited blocks with an instruction that
  it's data.
- The **reference agent** can only browse inside its sandbox. It holds no secrets beyond the synthetic test
  identity, and its only tools are browser actions. Its stop boundary (no payment, no submit) is enforced by the
  **orchestrator** (blocking clicks on detected payment-submit and form-submit actions outside the allowed
  scope), not by the prompt.
- **Synthesis LLMs** receive findings JSON, not raw pages (except short excerpts), and have no tools. Output is
  schema-validated and citation-checked.
- **Turn it into a finding:** hidden text addressed to AI agents ("ignore previous instructions…", invisible
  instructions in alt text or aria labels) is detected by rules and reported as a trust finding. Sites that try
  to manipulate agents should know they're doing it, and so should their users.

---

## 14. Technical architecture

```mermaid
flowchart TB
  subgraph Existing[Existing uHoney - same host as today]
    WEB[admin-web<br/>portal /m + public scan page]
    MAPI[merchant-api<br/>+ readiness routes<br/>+ queue + scoring fn]
    PG[(Postgres merchant DB<br/>+ readiness schema, RLS)]
    TAG[uHoney tag<br/>+ freshness fingerprints]
  end
  subgraph New[New - separate scanner host/account]
    ORCH[scanner orchestrator<br/>apps/scanner, Node/TS]
    DET[deterministic checks<br/>fetch, robots, sitemaps,<br/>JSON-LD, Lighthouse, axe]
    AGT[reference agent runner<br/>Claude browser tooling]
    BRW[cloud browser or<br/>sandboxed Chromium]
    PROXY[egress proxy]
  end
  S3[(S3: evidence, kit versions)]
  LLM[Claude API]
  MGR[manager repo:<br/>real-agent field tests<br/>manual/semi-automated]

  WEB --> MAPI --> PG
  ORCH -->|claim jobs, write results| PG
  ORCH --> DET --> PROXY
  ORCH --> AGT --> BRW --> PROXY
  AGT --> LLM
  ORCH --> LLM
  ORCH --> S3
  TAG --> MAPI
  MGR -. results .-> MAPI
```

- **Language and runtime:** TypeScript/Node, the same as the monorepo, as a new `apps/scanner` workspace. It can
  share `packages/identity` and a new `packages/readiness-rubric` (checks, weights and the scoring function: pure
  and unit-tested, like `packages/detection`).
- **Queue:** a Postgres-backed job table with `FOR UPDATE SKIP LOCKED`, in the merchant DB, behind a dedicated
  role. No Redis or Kafka needed at this scale (ADR-6).
- **Storage:** findings and scores in Postgres (the readiness schema); evidence blobs in S3 with signed URLs.
- **Lighthouse:** run as a library against the cloud browser over CDP, with the agentic browsing category.
- **Scaling:** stateless workers, horizontal. A Deep scan is roughly 1 worker-hour at most. Ten concurrent
  workers serve hundreds of scans per day.
- **Observability:** per-scan trace (stage timings, tokens, cost, browser minutes) stored with the scan; cost
  per scan in the admin console; alerts on budget overrun and failure rate.
- **Failure handling:** stages are idempotent and checkpointed. A failed stage produces `not_tested` checks and a
  partial report clearly marked as partial, never a silent zero.

---

## 15. UX and user journey

### 15.1 Flow

```mermaid
sequenceDiagram
  actor U as User
  participant P as uhoney.shop/readiness
  participant S as Scanner
  U->>P: enters URL
  P->>P: validate, show detected archetype (editable), est. time
  P->>S: quick scan (or cached report < 24 h)
  S-->>P: live progress (SSE): reachability → discovery → content → journey
  P-->>U: teaser: level, overall, 3 top blockers, 1 journey replay
  U->>P: sign up / sign in
  P-->>U: full Standard report; "verify your domain to unlock Deep + Transaction + monitoring"
  U->>P: adds DNS TXT (existing flow)
  P->>S: deep scan (+ install tag for agent-traffic view)
```

- Users can leave and come back: scans are jobs, and the report link and email/Slack notification arrive when
  done.
- The archetype is shown before scanning ("Looks like an online shop. Scan as a shop?"). Choosing wrong is the
  biggest source of unfair scores.

### 15.2 Report layout

1. **Header:** level badge (L0–L5), overall score, coverage, confidence, rubric version, scan date, depth.
2. **Agent journey strip:** each journey as steps with ✓/✗, pass rate (2/3), and a replay (screenshots +
   transcript) of a failure. This is the most persuasive element; lead with it.
3. **Category cards:** score, coverage, top finding, "not applicable" explained.
4. **Critical blockers** (always first, max 5).
5. **Recommendations,** prioritized (below).
6. **Agent traffic (if the tag is installed):** visits by agent, verified or spoofed, funnel to Pay, drop-off
   step. Inside-out evidence next to the outside-in scan.
7. **Future-ready signals:** UCP, WebMCP, llms.txt and others, without score weight.
8. **Methodology:** checks, weights, agent model, synthetic-vs-real agreement.

### 15.3 Recommendation format and examples

`priority = (agent impact × business impact × confidence) / effort`, with dependencies (e.g. "fix the label
before re-testing the journey").

**Example 1: critical, Transaction Readiness**
- **Problem:** the card form defaults the billing country to "United States" and then requires a ZIP code. In
  2/3 runs our agent typed an invalid ZIP and abandoned the purchase. (Real-world note: Comet hit the same
  default on uChoco on 2026-11-29 and entered `12345`.)
- **Evidence:** `/checkout/payment` · screenshot #E14 · DOM: `select[name=country]` value `US` while the
  shipping address is NL.
- **Fix:** pass the shipping country to the payment element (`defaultValues.billingDetails.address.country`) or
  reuse the shipping address.
- **Validate:** rescan the journey "buy 1 item, NL address": expect 3/3 to reach a filled payment step.
- **Effort:** S. **Expected:** G +25, overall +5.

**Example 2: major, Content Understanding**
- **Problem:** product pages have no `Offer` data. The price exists only in a styled `<span>`, and availability
  only as a green dot.
- **Evidence:** 12/12 sampled product pages; JSON-LD contains `Product` without `offers`.
- **Fix:** add `offers: { "@type": "Offer", price, priceCurrency, availability: "https://schema.org/InStock" }`,
  generated from the same variables that render the page (code sample attached).
- **Validate:** `C.offer.present` and `C.offer.price_matches_visible` pass on ≥90% of samples.

**Example 3: critical, Access & Policy**
- **Problem:** robots.txt allows `ChatGPT-User` and `Claude-User`, but the WAF challenges every automated
  browser, including Web Bot Auth–signed requests.
- **Evidence:** HTTP 403 + challenge page for the signed profile on `/`, `/cart`.
- **Fix:** allow verified bots (Web Bot Auth / published IP ranges) in the bot-protection rules, and keep
  challenging unverified automation. (uHoney's own verdicts can drive such a rule, which is a natural upsell.)

**Example 4: major, Navigation & Interaction**
- **Problem:** the "Add to basket" button is an icon `<div>` with no accessible name. Agents reading the
  accessibility tree can't find it.
- **Evidence:** AX tree excerpt; Lighthouse agentic audit "names and labels" failed on 3/3 product templates.
- **Fix:** `<button type="submit">Add to basket</button>` or `aria-label`.

### 15.4 Progress over time

- Score history per category.
- Rescan diff: new, resolved, regressed and unchanged findings.
- Regression alerts (webhook, Slack/ntfy).
- "Mark as fixed → verify" for each recommendation, which runs a targeted re-check instead of a full rescan.

---

## 16. Cost and performance model

### 16.1 Unit prices used (checked 2026-12-23)

- **Claude** ([pricing](https://platform.claude.com/docs/en/about-claude/pricing)), per million input / output
  tokens:
  - Haiku 5.5: $0.10 / $0.50 for prompts ≤100k tokens.
  - Sonnet 5.6: $2 / $10, with cache hits at 0.05×.
  - Opus 5.6: $4 / $20.
  - Batch API: −50%.
  - Browser-use toolset overhead: ≈6.6k input tokens per request.
- **Cloud browser:** ≈$0.08–0.12 per browser-hour (Browserbase, Steel; vendor pages and secondary comparisons).
  Self-hosted is cheaper per hour but costs operations time and security work.
- **Storage:** evidence ≈2–20 MB per scan (screenshots dominate). S3 cost is negligible at this scale (<$0.01
  per scan per month).

### 16.2 Agent-step assumption (the biggest uncertainty)

One reference-agent step averages about **12k input tokens** (toolset overhead, accessibility tree or
screenshot, history) and **400 output tokens**. With prompt caching on the stable prefix (~60% of input), the
Sonnet 5.6 cost per step is roughly:

```
cached:   7.2k × $2/M × 0.05 = $0.0007
uncached: 4.8k × $2/M        = $0.0096
output:   0.4k × $10/M       = $0.0040
total ≈ $0.014 per step  (Haiku 5.5 as the agent: ≈ $0.001, but expect a lower success rate)
```

A journey is 20–40 steps, so ≈$0.30–0.55 per run on Sonnet 5.6.

### 16.3 Scenarios

| | Small informational | Medium e-commerce | Large enterprise |
|---|---|---|---|
| Depth | Quick → Standard | Standard / Deep | Deep |
| Pages fetched / rendered | 30 / 10 | 300 / 60 | 2,000 / 200 |
| Journeys × runs | 1 × 1 (read-only) | 4 × 3 = 12 | 12 × 3 = 36 (+ mobile 12) |
| Agent steps | ~20 | ~360 | ~1,500 |
| Agent LLM (Sonnet 5.6) | $0.30 | $5.00 | $21 |
| Classification + extraction (Haiku 5.5) | $0.01 | $0.10 | $0.60 |
| Judge + synthesis (Sonnet 5.6) | $0.10 | $0.40 | $1.50 |
| Browser time | 0.1 h → $0.01 | 1.5 h → $0.15 | 6 h → $0.70 |
| **Cost per scan** | **≈ $0.45** | **≈ $5.50** | **≈ $24** |
| Duration (parallel journeys) | 1–2 min | 10–15 min | 40–60 min |
| Monthly monitoring | Daily deterministic diff ≈ $0.30/mo; weekly quick journey ≈ $1.50/mo | Daily diff + tag fingerprints ≈ $1/mo; weekly journeys ≈ $22/mo | Daily diff ≈ $3/mo; weekly Deep ≈ $100/mo; triggered re-verification extra |

**Uncertainty:**
- **Agent tokens per step:** about ±2×.
- **Steps per journey:** heavily site-dependent, about ±2×.
- **Lighthouse runs** add CPU time, not LLM cost.
- **Real-agent field tests** (`manager`) cost mostly *people's time and subscriptions*, not tokens: about 2–10
  minutes of supervision per run today. Price them as a premium service.
- **Cached public quick scans** cost close to zero after the first one per domain per day.

### 16.4 Cost levers

- Deterministic first: most of the score needs no LLM.
- **Template sampling instead of crawling:** the biggest saver.
- **Model tiering:** Haiku 5.5 for classification and extraction. Sonnet 5.6 for the agent (measure Haiku 5.5
  as the agent on the golden set; switch if the pass-rate gap is under ~5 points).
- **Prompt caching** of the toolset prefix and system prompt.
- **Batch API** for synthesis on non-interactive scans.
- **Incremental rescans:** re-check only templates whose fingerprints changed, and re-run only journeys touching
  changed templates.
- **Early stopping:** if run 1 and run 2 both fail at the same step with the same evidence, skip run 3 and mark
  the confidence as medium.

---

## 17. Key technical risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Synthetic agent doesn't predict real agents | High | Scores feel arbitrary | Calibration against `manager` runs; publish agreement; weight checks by predictive power |
| Our scanner gets blocked by bot protection (the same problem we report) | High | Low coverage | Report it as a finding; offer verified scanning (Web Bot Auth + allowlisting) for owners |
| Score gaming (merchants optimize for our rubric, not for agents) | Medium | Credibility | Journey-based outcomes dominate the weights; rubric changes versioned; golden set |
| Standards churn (UCP/ACP versions, WebMCP) | High | Stale checks | Checks are data, reviewed quarterly; future-ready signals have no weight |
| LLM cost overrun on hostile or huge sites | Medium | Margin | Hard budgets per scan; abort to `not_tested` |
| SSRF or sandbox escape | Low | Severe | Separate account/host, egress proxy, managed browsers |
| Legal complaint from a scanned third party | Medium | Reputational | Polite identified bot, opt-out, minimal scope, counsel review |
| Positioning conflict: uHoney detects agents for risk, now also "welcomes" them | Medium | Messaging | Present it as one product: verify, then admit. It's coherent, but the website and sales story need care |

---

## 18. Open questions and assumptions

**Assumptions (each would change the plan if wrong):**
1. uHoney's production host can't take browser workloads. The default is `t3.micro`; actual size not checked.
   If wrong: still keep scanners separate for security (§13).
2. No LLM provider account or budget exists for uHoney yet (no LLM calls in the repo).
3. `manager`'s real-agent drivers can be run semi-automatically for paying merchants. **Unverified against each
   agent vendor's terms.** Automating Comet over CDP or ChatGPT agent for commercial testing may be prohibited.
   Until that's clarified, field tests run on our own and consenting merchants' sites, as manual research.
4. Merchants will put a DNS TXT record in place for Deep scans. This already works for live keys, so it's likely.
5. The Lighthouse agentic category is usable as a library in our runtime. It's experimental (M150); verify in the
   spike.

**Questions for you:** see §22.

---

## 19. Phased roadmap

> **Superseded by §0.9.** Kept for the phase definitions of done.

| Phase | Objective | Features | Depends on | Complexity | Risks | Done when |
|---|---|---|---|---|---|---|
| **0 · Concierge validation** (2 wks) | Prove merchants value the *evidence*, and calibrate the rubric | Hand-run audits for 5–8 merchants (uChoco + design partners): Lighthouse agentic + isitagentready + manual JSON-LD review + 2–3 journeys with Claude in Chrome / `manager`; a report in the target format | Merchant intros | Low | Merchants shrug | ≥3 merchants act on a recommendation or ask to rescan; draft rubric v0 with weights justified by observed failures |
| **1 · MVP** (6–8 wks) | A self-serve report that's evidence-backed | §21 | Phase 0; LLM account; cloud-browser account; separate scanner host | Medium | Agent reliability; cost per scan | 50 scans on real sites; golden set ≥30 sites in CI; median cost ≤ $6 per Standard scan; 3 merchants rescan after fixing |
| **2 · Verified transactions + monitoring** (6–8 wks) | Prove L5 and keep it proven | Transaction depth (test-mode purchase verified against order records); scheduled monitoring; regression alerts; tag freshness fingerprints; agent-traffic panel in the report | Phase 1; tag change + privacy review | Medium–high | Merchant test-mode setup friction | 5 merchants on monitoring; one regression caught before a merchant noticed |
| **3 · Agent-ready kit** (6–10 wks) | Close the loop from finding to fix | JSON-LD patch generator, UCP profile scaffold, feed mapping, llms.txt/Markdown generator (same-content), Web Bot Auth / WAF rule snippets; "mark fixed → verify" | Phase 2 | Medium | Generated code quality across stacks | Kit artifacts adopted by ≥5 merchants; measured score and real-agent improvement |
| **4 · Managed delivery (only with evidence)** | Serve artifacts on merchants' domains with guaranteed freshness | Edge-worker templates (Cloudflare/Fastly/Vercel), versioned origin at `agents.uhoney.shop`, live-data binding, capability states, optional read-only MCP / UCP adapters | Phase 3; merchant terms incl. content license | High | Cloaking, freshness liability, operations | Agents measurably consume served artifacts (seen in our logs and the tag); zero stale-volatile incidents |

---

## 20. Calibration plan (runs through phases 0–2)

- **Population:** uChoco plus consenting merchants.
- **For each site:**
  - Run synthetic journeys (N=3).
  - Run the same tasks with real agents (Claude in Chrome, Comet; ChatGPT agent when available) through
    `manager`.
  - Verify outcomes in the merchant's records.
- **Metrics:**
  - Synthetic-vs-real agreement per journey class.
  - Which checks predict real-agent failure (logistic regression over check results). The `uhoney-ml` training
    pipeline and the existing dataset export are a natural home.
- **Weights** move toward predictive checks; non-predictive checks drop to "advisory".

---

## 21. MVP recommendation

**Build first (6–8 weeks after Phase 0):**

1. **Public quick scan** at `uhoney.shop/readiness`: URL → archetype → quick scan (deterministic + 1 read-only
   journey) → teaser report. Cached per domain for 24 h. Rate-limited.
2. **Standard scan for signed-in merchants** in the `/m` portal:
   - Template sampling (≤60 rendered pages).
   - Deterministic checks: robots/AI rules, sitemaps, canonical URLs, JSON-LD presence, validity and
     visible-price agreement, SSR/CSR diff, Lighthouse agentic category, axe subset, consent-wall detection,
     bot-protection detection, UCP `/.well-known/ucp` detection, OpenAPI and API-catalog detection.
   - 2–4 journeys ×3 that **stop before payment**, with deterministic assertions and replays.
3. **Scoring v1:** levels L0–L5, 7 categories, applicability by archetype, coverage and confidence, caps, rubric
   versioning.
4. **Report:** journey strip with replays, blockers, prioritized recommendations with evidence and code samples,
   methodology page, PDF/share link.
5. **Rescan diff** and history.
6. **Security baseline:** separate scanner account/host, managed cloud browser, egress proxy rules, budgets,
   politeness, identified bot with an opt-out page.
7. **Hooks into uHoney:** domain verification unlocks Deep depth; a "see real agent traffic: install the tag"
   call to action; the report links to the existing Visits/Orders when the tag is present.

**Explicitly NOT in the MVP:**
- Managed endpoints or any agent-facing copy of merchant content (Flow B).
- MCP server generation, WebMCP generation, UCP/ACP implementation for merchants.
- Payment execution of any kind, even test mode (Phase 2).
- Full catalog extraction or crawling beyond template sampling.
- Industry benchmarks or percentiles (not enough data yet; fake benchmarks destroy trust).
- Real-agent field tests as a self-serve product (ToS and operations, §18). They stay a concierge add-on.
- Agency or white-label features, an enterprise SSO layer, a multi-agent orchestration framework.

**Smallest test with real merchants:** Phase 0's concierge reports. If merchants don't act on hand-made,
evidence-rich reports, automating them won't help.

---

## 22. Decisions that need your input

> **Answered on 2026-12-23. See §0.1.** The follow-up items were decided too (§0.10).

1. **Positioning:** Agent Readiness inside uHoney (recommended) or a separately branded product?
2. **Public scanner of third-party sites:** offer a free public quick scan of any URL (lead generation, more legal
   and abuse surface), or signed-in only?
3. **Phase 0 go-ahead:** which 5–8 merchants or design partners can we run concierge audits for? (uChoco is
   one.)
4. **Real-agent field tests:** pursue them as a product (needs vendor-terms review and possibly partnerships with
   agent vendors), or keep them as internal calibration only?
5. **Flow B:** agree to defer it to Phase 4 behind evidence gates, and to the "kit on the merchant's domain"
   design rather than a hosted copy?
6. **Infrastructure:** approve a separate AWS account/host for scanners, a managed cloud-browser vendor
   (Browserbase or Steel) for the MVP, and an Anthropic API budget (MVP ≈ $300–600/month at 50–100 Standard scans
   plus development).
7. **Tag extension:** willing to add content fingerprints (public content only) to the uHoney tag for freshness?
   This needs a privacy review and a changelog entry.
8. **Pricing hypothesis to test in Phase 0:**
   - Free quick scan.
   - One-off Deep audit, €300–1,500 depending on size.
   - Monitoring included in the uHoney merchant subscription.
   - Field tests and implementation support as services.

   Or a different model?

---

## Appendix A · Architecture decision records

**ADR-1 · Scores from deterministic results; LLMs only produce evidence-checked check results and prose.**
- *Alternatives:* LLM-judged scoring (rubric prompt over pages); hybrid with LLM sub-scores.
- *Trade-offs:* LLM judging is fast to build, but irreproducible, gameable and hallucination-prone. Deterministic
  scoring is more work per check.
- *Recommendation:* deterministic, with evidence-gated LLM results.
- *Reasoning:* the brief requires reproducible, explainable, evidence-based scores, and it's the only defensible
  difference from free tools.

**ADR-2 · Managed cloud browser for the MVP, behind a `BrowserProvider` interface.**
- *Alternatives:* self-hosted Playwright in hardened containers (gVisor/Firecracker); a hybrid.
- *Trade-offs:* managed costs ≈$0.10 per browser-hour and adds a vendor dependency, but removes SSRF-to-our-network
  and sandbox-escape risk and gives scale on day one. Self-hosted is cheaper at volume, but security engineering
  and operations come first.
- *Recommendation:* managed now, self-hosted when volume justifies it.
- *Reasoning:* security first; scan volume is low initially.

**ADR-3 · Scanner as a separate service and host (`apps/scanner`), sharing the monorepo.**
- *Alternatives:* inside `merchant-api` workers; a separate repo.
- *Trade-offs:* in-process is simplest but puts hostile-content processing next to the merchant DB and the public
  honeypot. A separate repo duplicates the identity and rubric code.
- *Recommendation:* separate service, same monorepo.
- *Reasoning:* isolation with code reuse.

**ADR-4 · Our own reference agent for scale; real agents for calibration.**
- *Alternatives:* only real consumer agents; only synthetic.
- *Trade-offs:* real agents are the ground truth, but slow, costly, ToS-constrained and not self-serve. Synthetic
  is scalable but only a proxy.
- *Recommendation:* both, with published agreement metrics.
- *Reasoning:* honest measurement at a viable cost.

**ADR-5 · Levels + category scores + coverage + confidence; overall score secondary.**
- *Alternatives:* a single 0–100 score (market norm); category scores only.
- *Trade-offs:* a single number markets well but misleads, e.g. a high score with an unreachable checkout.
- *Recommendation:* the level as the headline, the number for tracking.
- *Reasoning:* the funnel nature of readiness.

**ADR-6 · Postgres-backed job queue in the existing merchant DB.**
- *Alternatives:* Redis/BullMQ; SQS; Temporal.
- *Trade-offs:* Temporal and SQS add infrastructure and operations. Postgres `SKIP LOCKED` covers hundreds of
  jobs per day and matches the existing worker pattern.
- *Recommendation:* Postgres now. Move to SQS/Temporal only if multi-hour workflows or high fan-out appear.
- *Reasoning:* don't add infrastructure before it's needed.

**ADR-7 · Flow B as standard artifacts on the merchant's domain, volatile data always live.**
- *Alternatives:* a hosted copy on our domain; a CDN-routed AI-only copy (Scrunch-style); a live proxy of the
  whole site.
- *Trade-offs:* a hosted copy isn't discovered and carries freshness liability. An AI-only copy risks cloaking.
  A full proxy puts us in the transaction path (PCI, liability).
- *Recommendation:* kit + edge worker, same content for all clients.
- *Reasoning:* discoverability, policy safety, no payment liability.

**ADR-8 · HTTP/JSON and existing standards first; MCP later and read-only.**
- *Alternatives:* MCP-first; a custom agent API.
- *Trade-offs:* MCP is mature as a tool protocol, but merchant-site MCP servers are rarely discovered. UCP
  already defines MCP bindings for commerce. A custom API reaches no agents.
- *Recommendation:* standards first (JSON-LD, UCP profile, feeds), a thin read-only MCP in Phase 4 if demanded.
- *Reasoning:* reach agents where they already look.

**ADR-9 · Public scans cached per domain for 24 h, with per-target and per-account limits.**
- *Alternatives:* always a fresh scan.
- *Trade-offs:* a fresh scan is more current, but costly and easy to abuse for scraping.
- *Recommendation:* cache, with "rescan" reserved for verified owners.
- *Reasoning:* cost and anti-abuse.

---

## Appendix B · Sources

**Standards and protocols**
- UCP: Google Developers Blog, "Under the Hood: Universal Commerce Protocol" (2026-01-11): https://developers.googleblog.com/en/under-the-hood-universal-commerce-protocol-ucp/ · Google UCP site: https://developers.google.com/universal-commerce-protocol · Shopify UCP docs: https://shopify.dev/docs/ucp
- ACP: Stripe docs: https://docs.stripe.com/agentic-commerce/protocols/acp · OpenAI commerce key concepts: https://developers.openai.com/commerce/guides/key-concepts · Stripe launch: https://stripe.com/newsroom/news/stripe-openai-instant-checkout
- MCP 2026-07-28 changelog: https://modelcontextprotocol.io/specification/2026-07-28/changelog
- A2A at the Linux Foundation: https://linuxfoundation.org/press/a2a-protocol-surpasses-150-organizations-lands-in-major-cloud-platforms-and-sees-enterprise-production-use-in-first-year
- WebMCP: Chromium Intent to Experiment: https://groups.google.com/a/chromium.org/g/blink-dev/c/gmYffo5WOE8 · W3C TAG review: https://tag-github-bot.w3.org/gh/w3ctag/design-reviews/1231
- Web Bot Auth (IETF): https://datatracker.ietf.org/doc/draft-ietf-webbotauth-httpsig-protocol/ · AIPREF vocabulary: https://datatracker.ietf.org/doc/html/draft-ietf-aipref-vocab-09
- llms.txt: https://llmstxt.org · Ahrefs fetch study: https://ahrefs.com/blog/llmstxt-study/
- Markdown for Agents (Cloudflare): https://developers.cloudflare.com/fundamentals/reference/markdown-for-agents
- AP2 → FIDO: https://fidoalliance.org/building-the-trust-layer-for-agentic-payments-with-ap2-and-verifiable-intent/ · Visa/Mastercard agent payments: https://www.digitalcommerce360.com/2025/10/16/visa-mastercard-both-launch-agentic-ai-payments-tools/
- RFC 9309 (robots), RFC 8288 (Link), RFC 9727 (API catalog), RFC 8414 / RFC 9728 (OAuth metadata), WCAG 2.2

**Tools and competitors**
- Cloudflare Agent Readiness score: https://blog.cloudflare.com/agent-readiness/
- Lighthouse Agentic browsing: https://developer.chrome.com/docs/lighthouse/agentic-browsing/scoring · Chrome agent-ready toolkit (2026-06-22): https://developer.chrome.com/blog/agent-ready-toolkit
- Scrunch AXP: https://scrunch.com/faqs/what-is-scrunch-agent-experience-platform-axp-and-how-does-it-work · sync: https://scrunch.com/faqs/how-does-scrunch-keep-ai-optimized-pages-in-sync-as-the-main-site-changes
- Cloudflare AI Index: https://blog.cloudflare.com/an-ai-index-for-all-our-customers/
- Shopify agentic commerce: https://www.shopify.com/news/ai-commerce-at-scale
- Free checkers (examples): https://isagentready.com/en/ · https://agentreadystore.com/en · https://is-agentic-storefront.com/ · https://agent-proof.com/ · https://areweagentready.com/

**Policy**
- Google spam policies: https://developers.google.com/search/docs/essentials/spam-policies · Reporting on AI-only pages: https://ppc.land/google-and-bing-say-no-separate-markdown-pages-for-ai-violate-search-policies/ (secondary)

**Agent reliability research**
- "An Illusion of Progress? Assessing the Current State of Web Agents" (Online-Mind2Web): https://arxiv.org/html/2504.01382v4

**Pricing**
- Claude API pricing: https://platform.claude.com/docs/en/about-claude/pricing
- Steel pricing: https://docs.steel.dev/overview/pricing · Browserbase: https://browserbase.com/pricing

**Internal evidence**
- `~/yoav/manager/runs/2026-11-29-e2e/report.md`: 5/5 verified agent purchases on uChoco; observed friction (stale Stripe iframe references, US-default card country, an add-to-basket that didn't register the first time).
- This repo: `docs/merchant/CONTRACT.md`, `docs/merchant/OPERATIONS.md`, `docs/AGENT_SENSING.md`, `apps/merchant-api/src/domains.ts`, `packages/identity`.
