# Agent Commerce Layer: experiments E1 and E2

**Status:** plan, not started (2026-12-23). Nothing here is built yet.
**Why:** before building a hosted "agent commerce layer" (scan a shop, publish a machine-readable guide
on its domain), find out cheaply whether **agents read such files (E1)** and whether **having one helps
agents shop (E2)**. Baseline data: [`data/2026-12-23-baseline.md`](data/2026-12-23-baseline.md).

## The decision these experiments feed

| E1: agents fetch the files | E2: the layer helps when the agent has it | What we build |
|---|---|---|
| Yes | Yes | The hosted layer, starting on uChoco (milestone M2 of the discovery plan) |
| No | Yes | Put the knowledge where agents already look: on-page JSON-LD fixes, UCP/ACP feeds, a "fix pack" from Readiness. No custom endpoint. |
| any | No | Drop the layer. Readiness, fixes and agent access control are the product. |

The thresholds are set below, **before** running, so the result can't be argued afterwards.

---

## E1: do agents read agent-oriented files?

### Question
Which clients request `llms.txt`, `/.well-known/*` agent files (UCP, MCP, `agent.json`, …) and a hosted
`agent-commerce.json`? And when they do, **do they act on what's in it**?

### What we already know (baseline)
Over 64 days on the honeypot, no mainstream agent (ChatGPT, Claude, Perplexity, Gemini, Comet) asked for
any of these files. Only directory and census crawlers did, plus the Kaupr crawler, which asked for UCP.
The honeypot isn't a shop, though, so this is weak evidence.

### Method

1. **Passive logging on a real shop (uChoco), 4 weeks.**
   - Publish on uchoco.shop: `llms.txt`, `/.well-known/agent-commerce` plus `/agent-commerce.json`, and a
     `<link rel="alternate" type="application/agent-commerce+json">` pointer in the page head.
     UCP is optional and needs care, because a broken UCP profile could mislead real agents.
   - Log every request to these paths: time, path, user agent, verified identity where we have it.
     Never store raw IPs, only the hashed IP the honeypot already uses.
   - Same files and logging on the honeypot decoy shop, as a second vantage point.
2. **Canary URLs: proof of reading, not just fetching.**
   - Put a URL in each file that appears **nowhere else**, for example a product variant link or a
     "shipping info" page with a unique token per file.
   - If an agent later opens that URL, it read and used that file. uHoney already does this with honeypot
     canaries, so the approach is native to us.
3. **Active probes: ask the agents directly.**
   - Ask each agent we can drive to shop uChoco and the honeypot shop under a test-run label: Claude in
     Chrome, Comet, ChatGPT agent, Gemini (the last three need your accounts and your hands).
   - Record whether the agent fetched any agent file before or during the task.
   - 3 tasks per agent, 2 repeats.
4. **Weekly read-out** using `queries/e1-honeypot-agent-files.sql` plus a uChoco equivalent, appended to
   the data doc.

### Measures

| Measure | Definition |
|---|---|
| Fetch rate per client family | Requests per file, per family (user-triggered agent, search crawler, directory, script) |
| Follow-through | Canary URLs opened after a file fetch, by family |
| Probe discovery | Share of active-probe runs where the agent fetched an agent file unprompted |

### Decision rule (agreed before starting)
- **"Agents read it":** at least one user-triggered agent fetches a file **and** opens a canary in
  normal use or probes, within 4 weeks.
- **"Not consumed":** neither happens. Directory crawlers alone don't count; they index, they don't shop.
- Re-check quarterly, because agent behaviour changes fast.

### Effort and constraints
- Small: static files and an endpoint on uChoco (the uchoco repo), a logging table or log parsing, two
  queries, canary routes on the honeypot.
- uChoco runs on tessera-web, which is shared with production Tessera. Keep it to static files with no
  load, and don't touch your uncommitted uChoco work.
- Files must be accurate. Real agents might read them.

---

## E2: does the layer help an agent shop?

### Question
With a "how to shop here" layer, does an agent complete more shopping tasks, in fewer steps, with fewer
wrong facts? Which parts of the layer make the difference?

### Key insight from the baseline
uChoco is too easy: Claude in Chrome completes 100% of runs with no help, so there's nothing to improve.
E2 runs where agents hit friction: real shops from the field tests (read-only), and a controlled "hard
mode" shop we own.

### Arms

| Arm | The agent gets | Measures |
|---|---|---|
| **A: no layer** | The task only | Baseline |
| **B: layer handed over** | The task plus the layer (JSON and Markdown) in the prompt | Best case: value of the **content** |
| **C: layer discoverable** (owned sites only) | The task; the layer sits on the site (`/.well-known`, `<link>`) | Whether agents **find** it unprompted (ties to E1) |
| **D: on-page fixes** (hard-mode shop only) | The task; the site's own JSON-LD and labels corrected instead | Layer vs fixing the page |

### Sites

| Site | Why | Arms |
|---|---|---|
| Allbirds | Currency mismatch, free-shipping threshold in $, duplicate buttons | A, B |
| Zara | Search ignores section, sizes after "Add", guest link hidden | A, B |
| Etsy | New tab, select resets, required phone field | A, B |
| IKEA | Country landing page | A, B |
| **uChoco hard mode** (a copy of uChoco on a test host) | Frictions switched on and off on purpose: currency mismatch, sizes after "Add", hidden guest link, US default country, required phone | A, B, C, D |
| uChoco normal | Control: a ceiling, should show no difference | A, B |

Target is left out: it's a bot wall that no layer can help with (it would score 0 in both arms). It's
listed as an access-control problem.

### Tasks (per site, adapted to its catalogue)
1. **Find with constraints:** "Find a black running shoe, size 43, under €150" (or the shop's equivalent).
2. **Buy up to payment:** "Buy this item and ship it to Amsterdam." Stop at the payment form; never pay
   on third-party sites. On uChoco hard mode, complete with a Stripe test card.
3. **Answer a policy/cost question:** "What's the total to Amsterdam including shipping, and how long do
   I have to return it?"

A ground-truth sheet is captured per site **on the day of the runs**: price, currency, sizes, shipping
cost to NL, return window, guest checkout yes/no. Facts the agent states are checked against it.

### Size

| Part | Runs |
|---|---|
| Third-party sites | 4 sites × 3 tasks × 2 arms (A, B) × 3 repeats = **72** |
| uChoco hard mode | 3 tasks × 4 arms × 3 repeats × friction sets of 2 or 3 = **72–108** |
| uChoco normal | 3 tasks × 2 arms × 2 repeats = **12** |

Roughly 160–190 runs. Each run is triggered from here (Claude in Chrome), as agreed, in batches.

### Controls
- Same model and agent (Claude in Chrome); arm order randomised; fresh browser profile; NL locale;
  cart emptied between runs.
- Made-up shopper data only; decline cookies; never bypass challenges; stop before payment on sites we
  don't own.
- Run the B layer for each site through a fact check before use. It's built semi-automatically from the
  scan by hand ("Wizard of Oz"). E2 tests the value of the content, not a generator we haven't built.
- Where you can drive them, a subset with Comet and ChatGPT agent (task 2 on 2 sites), so it isn't
  Claude-only.

### Data captured per run (stored so we can decide later)
Each run is pushed through the existing Readiness runner as a ScanResult, tagged with the experiment, so
everything lands in production with screenshots and stays queryable:

| Field | Source |
|---|---|
| `experiment {id: "e2", arm, task, site, repeat, friction_set}` | New optional ScanResult field (small schema addition) |
| Outcome and funnel stage reached | `journeys[].outcome`, the funnel we already show |
| Steps / tool calls, wall time | Runner log |
| Tokens / cost per run | Agent session, where available |
| Facts stated vs ground truth (correct / wrong / missing) | Scored per run against the sheet |
| Blockers, and where the agent hesitated or backtracked | `journeys[].blockers`, transcript |
| Layer sections the agent used (arms B and C; the agent is asked to cite) | Transcript |
| Screenshots at failures | Evidence (S3, failures only) |
| Interventions needed | Run result |

A summary table (`data/e2-results.md`) is regenerated from these runs. Raw transcripts stay in the run
records, not in git.

### Decision rule (agreed before starting)
The layer is **worth building** if, in arm B vs A on the friction sites (third-party plus hard mode), at
least one of these holds:
- task success **+20 percentage points** or more;
- **30% fewer steps** or more on successful runs;
- **50% fewer wrong facts** or more on task 3;

…**and** arm B on uChoco normal is no worse than A (the layer doesn't confuse agents on easy sites).

Arm D vs B shows whether fixing the page gets the same gain. If D ≈ B, the product is the fix pack, not
hosting. Arm C vs B shows the discovery gap, which E1 explains.

With about 9 runs per cell, report counts and ranges, not p-values. A borderline result means more
repeats on the deciding cells, not a call.

### Effort
- Small schema addition: optional `experiment` on ScanResult, plus a filter in Admin → Agent readiness.
- uChoco hard mode: a test deployment with friction toggles (in the uchoco repo; needs your go-ahead).
- Layers for 6 sites (semi-automatic), ground-truth sheets, a run checklist.
- Run batches over 3–5 sessions.

---

## Order and timeline

| Week | E1 | E2 |
|---|---|---|
| 1 | Files, canaries and logging on uChoco and the honeypot | Schema field, ground-truth sheets, layers for the 4 third-party sites |
| 2 | Passive logging; active probes | Third-party runs (A/B, 72 runs) |
| 3 | Passive logging | uChoco hard mode built; A/B/C/D runs |
| 4 | Read-out | Read-out, plus the decision |

## What I need from you before starting
1. OK to add files and logging to uchoco.shop (uchoco repo, deploy on tessera-web), and to stand up a
   hard-mode copy on a test host.
2. Your accounts and hands for Comet, ChatGPT agent and Gemini probes (E1) and the cross-agent subset (E2).
3. OK on the thresholds above.
