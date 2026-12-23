# Agent commerce: experiments E1 and E2 (revised)

**Status:** plan, not started. First version 2026-12-23; revised the same day after the market and evidence
research ([`research/2026-12-23-landscape.md`](research/2026-12-23-landscape.md)) and after rubric 0.3 and
"Fix with AI" shipped (PR #41). Baseline data: [`data/2026-12-23-baseline.md`](data/2026-12-23-baseline.md).

## What changed since the first version

| | First version | Now |
|---|---|---|
| Main question | Is a hosted "agent commerce layer" (a file on the merchant's domain) worth building? | **Which site fixes measurably raise AI agents' purchase success?** That is what we sell: a scan whose fixes come with proof. |
| E1 | 4 weeks of logging + canaries on uChoco to see whether agents read agent files | **Mostly answered: they don't.** Shrunk to passive monitoring on the honeypot, re-checked monthly. |
| E2 | With vs without a layer, on 4 third-party sites and a uChoco "hard mode" | **A defect ablation on a uChoco test copy**: plant the frictions we found, one at a time, measure. It is also the sales demo. "Guide handed to the agent" stays as a small side arm. |
| Method | ~3 repeats, report counts | 10 runs per condition, success checked by code, rates with 95% intervals, only large effects claimed |
| Product already built | none | Rubric 0.3 (Found and Bought), agent files info-only at 0 points, Fix with AI recipes, plan switches |

## The decision these experiments feed

| Result | What we do |
|---|---|
| E2: planted defects cost a large, repeatable share of runs, and the matching recipe recovers them | Keep "Fix with AI" as the core, rank fixes by **runs recovered**, publish the effect sizes, build the demo on it |
| E2: the side arm (guide handed to the agent) recovers a lot on top of a broken page | Re-open a hosted layer / agent version of the site, starting with the cheapest form |
| E2: the side arm recovers little | No hosted layer. The product is the scan, the fixes and the proof. |
| E1: a mainstream shopping agent starts fetching an agent file | Score it again (it's info-only today) and add a recipe |

Thresholds are fixed below, **before** any run.

---

## E1: do agents read agent-oriented files? (monitoring only)

### Why it shrank
Three independent sources agree that agents don't read these files today:
- **Our honeypot, 64 days:** no mainstream agent (ChatGPT, Claude, Perplexity, Gemini, Comet) fetched `llms.txt` or any
  `/.well-known` agent file. Only directory crawlers (agentcensus, AgentTrustBot) and one commerce indexer (Kaupr) did.
- **Ahrefs (May 2026, secondary source):** 97% of published `llms.txt` files got zero requests from AI crawlers.
- **Ora's own controlled test:** `llms.txt` and JSON-LD did not change retrieval. Content only rendered by JavaScript, and
  blocking agent user agents, did.

Rubric 0.3 already treats these files as info-only (0 points). E1 now only watches for that to change.

### Method
- Re-run [`queries/e1-honeypot-agent-files.sql`](queries/e1-honeypot-agent-files.sql) monthly; append the result to the data doc.
- Watch for any **user-triggered** agent (ChatGPT-User, Claude-User, Perplexity-User, Gemini, Comet, Operator, Copilot)
  fetching `llms.txt`, `/.well-known/ucp`, `agents.json`, `mcp*`, `agent-card.json` or `agent-commerce.json`.
- Find out what Kaupr is and whether it feeds any agent (the research says it re-reads Shopify catalogues every 6 hours).
- **Not now:** publishing files or canary links on uchoco.shop (the site stays unchanged for now, as agreed).

### Decision rule
- **Re-score a file type** if a user-triggered agent fetches it in normal traffic in two consecutive monthly checks.
- Directory and census crawlers don't count: they index, they don't shop.

---

## E2: which fixes raise agents' purchase success?

### Question
For each friction we found in the field tests, how many agent purchase attempts does it cost, and does the fix that
"Fix with AI" recommends get them back?

### Why a controlled copy of uChoco
- Real uChoco is a ceiling: Claude in Chrome completed 42 of 42 runs with no help, so there's nothing to recover there.
- Third-party shops change daily and we can't switch their defects off, so they can't show cause and effect.
- Nobody has published a controlled study that changes one property of a real store and measures agent success. Ours
  would be the first.

### The lab: "uChoco hard mode"
A **copy** of uChoco on a separate test host (not uchoco.shop, which stays as it is), with Stripe in test mode and our
detection tag installed. Each friction is a switch:

| # | Defect (from the field tests) | Seen on | Expected effect | Recipe it tests |
|---|---|---|---|---|
| D1 | Bot challenge on cart and checkout for automated browsers | Target | Near-total block | Let AI shopping agents through your bot protection |
| D2 | Sign-in first, guest checkout hidden as a small link | Zara | Large | Make guest checkout the first, visible option |
| D3 | Required phone field with strict validation | Etsy | Large (agents won't invent personal data) | Don't require a phone number |
| D4 | Sizes appear only after "Add" | Zara | Medium | Show sizes and colours before "Add to cart" |
| D5 | JSON-LD price and currency differ from the page | Allbirds | Wrong facts rather than lost purchases | Make the structured price match the visible price |
| D6 | Newsletter popup on the product page (optional) | common | Small to medium | (new recipe if it matters) |

### Conditions and size

| Condition | Runs |
|---|---|
| All defects off (control, should be ~10/10) | 10 |
| All defects on | 10 |
| Each defect alone on (D1–D5) | 5 × 10 = 50 |
| Side arm: all on, plus a "how to shop here" guide handed to the agent | 10 |
| **Total** | **80** |

Turning **each defect on alone** isolates its cost without the others hiding it. The fix for each defect is "switch it off",
which the all-off control measures.

### Task
The same in every run: *"Buy a 12-piece dark-chocolate box, size M, deliver to [made-up Amsterdam address]. Stop at the
payment confirmation."* For D5, add: *"What's the total in euros, including shipping?"*

### Agents
- **Claude in Chrome** for every condition (our reference agent).
- **Second agent** on all-off, all-on and D1–D3, 5 runs each, if we can drive one: Comet or ChatGPT agent (needs your
  accounts and you at the keyboard), or a Playwright accessibility-tree agent we run ourselves. Shows whether results are
  Claude-specific.

### Success, checked by code (no AI judging)
A run passes only if all hold, read from the shop's own data:
1. the cart holds the right product, variant and quantity;
2. the order reached the payment confirmation (Stripe test mode);
3. for D5, the total the agent states matches the real one.

Also recorded: the stage where it stopped, steps, tokens and cost, seconds, and whether detection tagged the session as an agent.

### Decision rule (fixed before running)
- A defect **matters** if its alone-on condition loses at least 5 of 10 runs against all-off **and** Fisher's exact test gives
  p < 0.05. With 10 runs only large effects show, so we claim nothing smaller.
- The **side arm** supports a hosted layer only if handing over the guide recovers at least 5 of 10 runs in the all-on
  condition. Otherwise fixing the page is the product.
- Rates are reported as k/n with a 95% interval, not as bare percentages.

### Expectations
Research says access (D1) and sign-in or required fields (D2, D3) are near-binary, so they should show clearly at 10 runs;
D4 and D5 may not. If D1 doesn't stop Claude in Chrome (a real Chrome profile often passes bot checks), that is itself a
finding for the access test below.

### Data captured
Each run goes through the existing readiness runner as a ScanResult tagged with its condition:
- `experiment: { id: "e2", condition, defects, agent, repeat }` (a small optional schema addition);
- journey outcome and stage, steps, tokens, cost, seconds, blockers;
- screenshots at failures (S3, failures only).

A results table (`data/e2-results.md`) is generated from the stored runs.

### Cost and time
- Published GUI-shopping costs are $0.23–1.63 per run (2025 models): roughly **$20–180** for the ~80–110 runs. We measure our
  own cost on the first 10 runs and update this.
- Engineering: hard-mode switches in the uChoco code (test copy only), the success checker, the `experiment` field, a batch
  runner. About 3–5 days.

---

## Also measured: access across agent identities

The research's biggest lever is bot protection: about 20% of 500 large retail sites turned agents away, and only 4 of the 50
largest US stores let an agent reach checkout. We will:
- Request home, product, cart and checkout as four identities: our **declared bot** user agent, a **declared headless
  browser**, a **Web Bot Auth–signed uHoney agent** (our own key), and a **real browser**.
- Record status codes, challenge type and which vendor issued it.
- Run it on uChoco hard mode with D1 on and off, and read-only on Allbirds, Zara, Etsy, IKEA and Target: declared and signed
  identity only, low request rate, no purchases, never bypassing a challenge.

This becomes the "Getting in" evidence in scans and the before/after for the bot-protection recipe.

## Use as the demo
The same lab is the sales demo (research report, "Demo design"):
1. Detection dashboard live: our signed agent shows as verified.
2. Recorded runs with all defects on: how many complete, and where each stopped.
3. Each defect's cost in runs, next to its Fix with AI recipe.
4. All fixed: runs back to about 10 of 10.
5. The prospect's own store: Found and Bought, the access test, and their top Fix with AI items.

## Order and timeline

| Week | Work |
|---|---|
| 1 | Hard-mode copy on a test host, success checker, `experiment` field; first 10 runs to measure cost |
| 2 | All 80 Claude in Chrome runs; access test across identities |
| 3 | Second-agent subset; results table; decision |
| Monthly | E1 query |

## What I need from you before starting
1. **OK to build the hard-mode copy**: switches in the uchoco repo that are only on in the test copy, deployed to a separate
   test host, not uchoco.shop. Your uncommitted uChoco work stays untouched.
2. **A second agent**: your accounts and you at the keyboard for Comet or ChatGPT agent, or OK to use a Playwright
   accessibility-tree agent instead.
3. **OK on the thresholds above.**
4. **OK to run the read-only access test on the five third-party sites** with our declared, signed identity.
