# Sell completion, not readiness scores, to merchants

**Bottom line.** Plenty of companies help websites deal with AI agents. Almost none of them measure whether an agent can actually *buy* on a given e-commerce site. The big funding went elsewhere:

- **Answer visibility.** Profound has raised about $335M. Bluefish has raised $68M. Both measure how a brand shows up in LLM answers.
- **Serving agents a separate version of the site from the edge.** Ora raised $75M. Sitecore bought Scrunch for about $225M.
- **Free static scanners.** Cloudflare, Ora Ranker and dozens of Shopify apps check robots.txt, llms.txt, schema and protocol files. These are now free lead magnets.

Real browser-agent checkout tests exist only at small or indie vendors. The independent evidence points to the same few levers. Bot walls at the firewall turn away about 20% of large retail homepages, and 27 of the 50 largest US stores stopped a headless agent before checkout. Agents fail on filters, variants and popups. Agents depend heavily on the page's accessibility tree. An API or structured path roughly doubles task success. The checklist items most scanners push, llms.txt and bare JSON-LD, show no measurable effect on agent success. Our own 64-day honeypot logs agree.

Standards are thin outside UCP. UCP reaches about 22% of e-commerce domains, almost all of it because Shopify turned it on by default. ACP, merchant-side MCP and /.well-known agent files are close to zero on retail sites.

uHoney already has the two pieces nobody else has put together: real end-to-end agent journeys, and first-party detection of real agent sessions and how far they get in the funnel. We should change the product to:

- run repeated, statistically defensible journeys automatically;
- test access separately for each agent identity (declared bot, headless, signed, real browser);
- re-weight the rubric toward access and checkout completion;
- close the loop from "scan predicts" to "telemetry proves."

The demo should be a controlled before/after on uChoco with planted defects, plus a pre-run baseline on the prospect's own store.

---

## Executive summary

**What the market sells.** Four groups of companies optimize for AI agents today:

1. **Prompt-sampling visibility trackers.** Profound, Bluefish, Peec, Otterly, AthenaHQ, Evertune, Ahrefs, Semrush and Writesonic run prompts through AI engines and report share of voice. Funding and pricing in this group are by far the highest.
2. **"Agent experience" (AX) edge layers.** Ora Front and Scrunch AXP use a Cloudflare Worker or Snippet to send agent traffic to a cleaner, server-rendered version of the site.
3. **Free static readiness scanners.** Cloudflare isitagentready, Ora Ranker, is-agentic.com and Shopify apps score files and protocol signals.
4. **Checkout and payment infrastructure.** Rye, Firmly, Nekuda, Stripe, Visa and Mastercard. They make agents *able* to pay; they don't diagnose a merchant's site.

The closest thing to our product is Ora. Ranker runs real agent sessions, and Front "checks whether agents can finish the task." But checkout is only 10% of Ranker's score, and Ora's 274k-site report has no e-commerce checkout data.

**What the evidence says works.** Ranked by evidence strength, the levers with the clearest support are:

1. Not blocking agents at the firewall or bot-management layer. This is binary, common and cheap to test.
2. Server-rendering prices and variants.
3. Removing popups and interstitials.
4. Labelled, native form controls for search, filters, variants and checkout.
5. Stating the all-in total and return terms before payment.
6. Offering a structured or API path.

Bare JSON-LD shows only a small effect. llms.txt shows none. No public study ties any site change to revenue.

**What the standards look like.** UCP is real on the supply side, about 22% of e-commerce domains, but it is a Shopify platform effect and Google's checkout is approval-gated in the US. ACP is a discovery feed since OpenAI scaled back Instant Checkout in March 2026. MCP and well-known agent files are effectively absent on retail sites. Web Bot Auth is verified by every major edge vendor but is still an IETF draft. Enforcing it usually needs a manual allowlist rule.

**What to change.**

- *Add:* repeated runs with confidence intervals; a four-profile access matrix; telemetry-backed before/after reporting; a second agent mode; feed, markup and page data-parity checks; per-stage token-cost measurement.
- *Change:* re-weight the rubric by measured effect, and rank fixes by funnel impact instead of rubric points.
- *Drop:* llms.txt and /.well-known agent-file scoring; single-run verdicts; manual scans.

**How to demo it.** Run a controlled ablation on uChoco, turning planted defects on and off one at a time with 10 runs each. Show our own signed agent appearing live in the detection dashboard. Then show a pre-run baseline on the prospect's store and one competitor. Cost is roughly **$16–115 for the uChoco ablation** and **$90–650 for a full pilot**, based on published per-run agent costs.

---

## Four vendor groups, and none measures checkout

The money follows marketing budgets, not conversion outcomes.

**Profound.** Profound raised a $96M Series C at a $1B valuation in February 2026 ([GlobeNewswire](https://www.globenewswire.com/news-release/2026/02/24/3243475/0/en/Profound-Raises-Series-C-at-1B-Valuation-to-Lead-a-New-Category-of-Marketing.html)). It reportedly followed with a $180M Series D at $1.8B in September (search snippet only, release not read) ([Profound newsroom](https://www.tryprofound.com/newsroom/profound-raises-usd180m-series-d-at-usd1-8b-valuation-to-build-the-ai-platform-for-marketing-teams)). Its "Shopping" module tracks product visibility in ChatGPT Shopping. It does not test the merchant's flow, and no public e-commerce uplift case study was found ([ecomaireviews](https://ecomaireviews.com/reviews/profound/)).

**Scrunch (now Sitecore).** Scrunch's AXP is the most mature edge layer. A Cloudflare Snippet sends ChatGPT-User, PerplexityBot and Applebot requests to a Scrunch-hosted origin that serves pre-approved, server-rendered HTML. Googlebot is deliberately not routed, so AXP does not touch Google AI Overviews ([AI Rank Lab](https://www.airanklab.com/blog/scrunch-ai-review)).

**Ora.** Ora builds the same kind of layer and adds a loop that "simulates fixes on agents before launch." Its founders combine GPT Researcher/Tavily experience with leadership of agentic commerce at Shopify ([Unite.AI](https://www.unite.ai/ora-raises-75m-across-seed-and-series-a-to-build-an-agent-ready-web/)). That background makes Ora the most likely funded entrant into exactly our space.

**Checkout testers.** Real checkout testing is happening only at small or indie vendors: H0rowitz, Aggentic, ucptools, AigentReady and Lazy-ants ([h0rowitz](https://h0rowitz.github.io/); [aggentic.ai](https://aggentic.ai/)). VitalHound ran the one published large funnel test. On the 50 largest US stores, a headless agent got 32 homepages to load, 10 product pages, 5 carts and just **4 checkouts**. **27 were stopped by bot protection** ([VitalHound](https://vitalhound.com/research/ai-shopping-readiness)).

### Competitor landscape

Labels used in the table: (V) means a vendor claim, (3P) means a third-party estimate, and (U) means unverified or conflicting.

| Company | Category | Method | Outputs | Buyer | Pricing | Funding / traction | Proof of value |
|---|---|---|---|---|---|---|---|
| **Ora** (Ranker, Front, AgentReady) | AX infrastructure + free scanner + standard | **Ranker:** real agent user agents run sessions with protocol handshakes; 4 layers (Discovery 20, Access 30, Usability 40, Payments 10). **Front:** a Cloudflare Worker serves an agent-facing site plus an `ask` endpoint ([ora.ai/methodology](https://ora.ai/methodology); [ora.ai/front](https://ora.ai/front)) | 0–100 score and letter grade, fixes, leaderboard, annual report; Front serves agents directly | Mid-market to enterprise, cross-industry | Ranker free; Front Free / Starter / Growth / Enterprise, dollar amounts not shown | $75M seed + A (Sequoia, Index, Bessemer), Dec 2026; "200k+ companies" scanned (V) ([Unite.AI](https://www.unite.ai/ora-raises-75m-across-seed-and-series-a-to-build-an-agent-ready-web/)) | "+170% task completion at 95% lower cost"; MongoDB −80% failed requests, +~25% recommendations (V). Another outlet reports "+270%", which conflicts (U) ([businessmodelanalyst](https://businessmodelanalyst.com/ora-75-million-ai-agent-tax-websites-pay/)) |
| **Scrunch AXP** (Sitecore) | AX edge layer + visibility + log analytics | Cloudflare Snippet routes AI user agents to a hosted server-rendered origin; Agent Pages; log-based crawler analytics | Citations, agent traffic split into training / indexing / retrieval, agent-served pages | Enterprise marketing | Core $250/mo; AXP Enterprise-only, custom (3P) | $26M raised; acquired by Sitecore for about $225M, June 2026 ([AI Rank Lab](https://www.airanklab.com/blog/scrunch-ai-review)) | Akamai pilot: +85% citations over 7 weeks (V; confounded by content rewrites; measures citations, not revenue) |
| **Profound** | Visibility tracker + agent analytics | Prompt sampling across about 11 engines; crawler and agent log analytics; ChatGPT Shopping tracking | Share of voice, which agents hit the site, product visibility | Enterprise CMO | Demo-only; Enterprise median about $35K/yr (3P) ([shila.so](https://shila.so/blog/profound-pricing)) | About $335M raised; $1.8B valuation (snippet) | No public e-commerce uplift case found |
| **Bluefish** | Visibility / "agentic marketing" | Millions of prompts daily, including Amazon Rufus | Brand framing across engines | Fortune 500 | Estimated $150K–$500K+/yr (3P) ([meev.ai](https://meev.ai/reviews/bluefish-ai)) | $68M total; $43M Series B, Apr 2026 ([Pulse 2.0](https://pulse2.com/bluefish-43-million-series-b-fuels-expansion-of-agentic-marketing-platform/)) | "Double- and triple-digit gains," no specifics (V) |
| **Peec, Otterly, AthenaHQ, Evertune, Ahrefs Brand Radar, Writesonic** | Mid-market visibility trackers | Prompt sampling | Mentions and citations | SMB to mid-market marketing | About $29–$800/mo (3P, sources conflict) ([aboutmartech](https://aboutmartech.com/blog/ai-visibility-tool-pricing/); [rework](https://resources.rework.com/tools/aeo-ai-visibility/best-semrush-ai-toolkit-alternatives)) | Peec about $29M; Evertune about $20M (3P) | Vendor dashboards only |
| **Botify** | Enterprise SEO repositioned for agentic commerce | PageWorkers edge changes; Agentic Catalog builds ACP/UCP feeds (tech preview) | Schema and copy at scale; feeds | Enterprise retail SEO | Median about $74K/yr (3P) ([crawlraven](https://crawlraven.com/blog/botify-review)) | Established | Vestiaire +50% clicks; classic SEO, not agent-specific (V) ([Botify](https://www.botify.com/customers/vestiaire-collective-50percent-click-lift-with-botify)) |
| **Cloudflare isitagentready** | Free static scanner | 18 checks (find / read / access / pay); commerce checks reported but unscored; no llms.txt by default ([Cloudflare](https://blog.cloudflare.com/agent-readiness/)) | Level 0–5, API, MCP | Everyone (lead magnet for Cloudflare) | Free | Radar data at internet scale | None. Readiness only |
| **VitalHound** | Scanner + research | Declared-UA crawl of 1,000 sites; headless Chrome checkout test on the top 50 US stores | Access, funnel, token weight, protocols | Unclear | Not found | Published method | Independent-style benchmark ([VitalHound](https://vitalhound.com/research/ai-shopping-readiness)) |
| **Shopify apps** (Innoven, FoundGPT, AI Commerce Ready, Tacey) | Product-data readiness | Reads product fields "the way an agent reads it"; ACP field checks | Copy rewrites, llms.txt, scores | Shopify SMBs | Free, then $19–$199 credit packs ([Shopify App Store](https://apps.shopify.com/agentic-commerce-readiness)) | Innoven app had 0 reviews | No outcome data |
| **Small checkout testers** (H0rowitz, Aggentic, ucptools, AigentReady, Lazy-ants) | E2E agent audits | Playwright and headed Chrome passes; UCP checkout simulation; staging tests | Traces, friction lists | SMB / mid-market | Free audits or fixed-price | Indie | Methods unverified ([lazy-ants](https://lazy-ants.com/agentic-commerce-readiness); [ucptools](https://ucptools.dev/simulator)) |
| **HUMAN, DataDome, Akamai** (+ Visa TAP) | Bot and agent trust management | Web Bot Auth verification plus behaviour scoring | Allow / challenge / block for each agent | Security and fraud teams | DataDome Agent Trust included in Bot Protect ([DataDome](https://datadome.co/changelog/agent-trust-at-datadome-the-ai-control-plane-for-managing-agentic-traffic/)) | Forrester Wave Leaders: DataDome, HUMAN (2ND) | Fraud reduction; not conversion |
| **UCP Checker, Nekuda Protocol Scout** | Protocol validators | Crawl and validate `/.well-known/ucp` | Validity, capabilities, latency | Developers | Free | UCP Checker indexed 6,540 live domains ([ucpchecker](https://ucpchecker.com/blog/google-universal-cart-ucp)) | n/a |
| **Rye, Firmly** | Checkout infrastructure (adjacent) | Universal checkout API from any URL; one integration for "Buy Now" across AI surfaces | Agents able to transact | Agent builders, merchants | n/a | Rye about $14M (2ND); Firmly $5.2M, or a $15M A (U) ([Rye](https://rye.com/blog/agentic-commerce-startups)) | Powers Perplexity native checkout (Firmly) |
| **Agentcensus, AgentTrust, Kaupr** | Census and data crawlers (the ones in our logs) | Probe 18 discovery files; read Certificate Transparency logs; index Shopify catalogs | Datasets, directories, commercial intel | Researchers, sales intel | Data / API | Operators unnamed ([agentcensus.dev](https://agentcensus.dev/); [agenttru.st](https://agenttru.st/crawler); [kaupr.com](https://kaupr.com/about/crawler)) | n/a. These are not real shopping agents |

**How competitors prove value today.** Each vendor's proof rests on its own metric, almost always a proxy: citations, mentions, a readiness grade, or "failed requests." The one figure that comes from a controlled design is Ora's internal test: 19 configurations, 190 probes. It cuts against most of the cheap scanners. JavaScript-only content and user-agent blocking broke retrieval, but **llms.txt and JSON-LD did not change retrieval outcomes** ([Unite.AI](https://www.unite.ai/ora-raises-75m-across-seed-and-series-a-to-build-an-agent-ready-web/)).

**How competitors demo.** Demos follow a common template: a free instant score, a public leaderboard or "state of" report, and vendor case-study percentages. Nobody shows a before/after agent task success rate on the merchant's own store. That gap is the opening.

---

## Access, rendering and controls beat files and markup

The benchmark literature gives one consistent picture. Frontier agents finish roughly **30–75% of realistic shopping tasks**, and their failures cluster in places a merchant can fix.

**WebMall.** WebMall tested 4 WooCommerce shops on 91 tasks ([arXiv 2508.13024](https://arxiv.org/html/2508.13024v1)):

- Best basic-task completion was 75% (GPT-4.1) and 72.9% (Claude Sonnet 4). Advanced tasks topped out at 53.5%.
- **Removing the accessibility tree cut Claude's basic-task completion from 66.7% to 10.4%.** Adding vision on advanced tasks *raised* cost from $1.02 to $1.63 and *lowered* completion to 37.2%.

**Live-web studies.** DeepShop found the best deep-research systems at about 30% success. The dominant failure was typing price and sort constraints into keyword search instead of using the site's filter UI ([arXiv 2506.02839](https://arxiv.org/html/2506.02839v1)). ShoppingBench names attribute mismatch as the largest error class ([arXiv 2508.04266](https://arxiv.org/html/2508.04266v1)). Human-evaluated Online-Mind2Web put most agents at about 30%, far below their self-reported numbers ([arXiv 2504.01382](https://arxiv.org/html/2504.01382v4)).

**Dark patterns and popups.** Dark patterns steer agents *more* than humans, and the effect grows with model capability ([DECEPTICON, arXiv 2512.22894](https://arxiv.org/html/2512.22894v1)). Pop-ups trip screenshot-based computer-use agents more than DOM-driven ones ([SusBench, arXiv 2510.11035](https://arxiv.org/pdf/2510.11035)).

**What this means for our scanner.** Claude in Chrome reads both the accessibility tree and screenshots, so a single-agent scan sees only one failure profile. These are failure taxonomies, not per-site ablations. No public study yet says "labelled variant selectors add X points." That missing evidence is something we can produce ourselves.

### Access is the first and biggest lever

Access is where the measured effect is largest, and it is binary:

- **18.9% of 555 merchant homepages** were unreadable to both a declared bot and a declared headless browser. **3 of 4 large merchants refused declared agent profiles at the offer page** ([arXiv 2610.17378](https://arxiv.org/abs/2610.17378)).
- VitalHound found **20% of 500 retail sites** turned its agent away. **98% of the blocking sites allow every AI crawler in robots.txt**, so the block comes from the firewall (WAF). **0 of 178 Shopify stores blocked, against 24% of other retailers** ([VitalHound](https://vitalhound.com/research/ai-shopping-readiness)).
- A Blend Commerce audit independently found 14.5% of 200 leading US/UK retailers blocking at the homepage ([palai.media](https://palai.media/en/news/anti-fraud-systems-block-ai-shopping-agents)).
- **79.7% of 698,214 sites failed to challenge a spoofed ChatGPT user-agent** (vendor consortium, secondary source) ([wal.sh](https://wal.sh/research/bot-agent-trust-management-2026/)).

So blocking is simultaneously too aggressive toward real agents and too lax toward fakes. That is exactly the problem uHoney's verified / claimed / spoofed classification addresses.

### Structured access helps; bare markup and llms.txt do not

**API or structured paths.** API-based agents on WebArena scored 29.2% against 14.8% for browsing-only agents, and 38.9% as a hybrid ([arXiv 2410.16464](https://arxiv.org/pdf/2410.16464)). That is a WebArena result, not a live-shop one.

**JSON-LD and page redesign.** In a controlled four-domain study, adding JSON-LD alone gave a small effect (Δ = +0.17, d = 0.18). Redesigning the page for agents, with instructions, breadcrumbs and search, gave about +30% accuracy ([arXiv 2603.10700](https://arxiv.org/abs/2603.10700), preprint).

**llms.txt.** Ahrefs found **97% of about 137k llms.txt files got zero AI-crawler requests in a month** (secondary summary) ([auxfirst](https://auxfirst.com/news/llms-txt-evidence.html)). Our honeypot saw no mainstream agent fetch llms.txt or /.well-known files over 64 days.

**Page weight.** The median retail homepage weighs **193,713 tokens, of which visible text is 0.8%**. 70% exceed 128k tokens ([VitalHound](https://vitalhound.com/research/ai-shopping-readiness)). That makes cost and context overflow a real, measurable problem.

### Techniques that work vs. don't

| Technique | Strongest evidence | Type / strength | Verdict for our scan |
|---|---|---|---|
| Allow verified agents at the WAF / bot manager; don't challenge signed agents | 20% retail blocked, 98% of them via WAF not robots.txt; 27 of 50 top stores blocked before checkout ([VitalHound](https://vitalhound.com/research/ai-shopping-readiness)); 18.9% unreadable, 3 of 4 refuse at offer ([arXiv 2610.17378](https://arxiv.org/abs/2610.17378)) | Independent-style observational; **strong**, binary effect | **Top priority**; largest demonstrable gain |
| Server-render price, variants and stock (no JS-only facts) | Ora controlled test: JS-only answers fail for plain-fetch clients (V) ([Unite.AI](https://www.unite.ai/ora-raises-75m-across-seed-and-series-a-to-build-an-agent-ready-web/)); 28–39% of retail sites show no readable price ([VitalHound](https://vitalhound.com/research/ai-shopping-readiness)) | Controlled (vendor) + observational; **moderate–strong** | High priority |
| Native, labelled controls for search, filters, variant, add-to-cart and checkout fields | Accessibility tree vs vision-only: 66.7% → 10.4% for Claude ([arXiv 2508.13024](https://arxiv.org/html/2508.13024v1)) shows agents *depend* on it; "78% → 42%" accessibility claim **unverified** ([WebYes](https://www.webyes.com/blogs/accessibility-tree-ai-agents/)) | Benchmark (agent-side, not a site-side ablation); **moderate** | High; also a WCAG selling point; native HTML before ARIA ([Roselli](https://adrianroselli.com/2025/10/openai-aria-and-seo-making-the-web-worse.html)) |
| Filters and sort as real controls reachable by URL; search that tolerates attribute queries | DeepShop, WebMall and Online-Mind2Web failure taxonomies | Benchmark taxonomy; **moderate** | Medium–high |
| Unambiguous variant and attribute naming (size, pack vs unit) | Attribute mismatch is the largest error class ([arXiv 2508.04266](https://arxiv.org/html/2508.04266v1)); our field test found sizes only appear after "Add" | Benchmark; **moderate** | Medium–high |
| No blocking popups or interstitials on PDP, cart or checkout | SusBench, TrickyArena, DECEPTICON ([arXiv 2510.18113](https://arxiv.org/html/2510.18113)) | Benchmark; **moderate** | High; cheap fix |
| All-in total, shipping and returns stated before payment | Total decidable for only 18 of 330 merchants ([arXiv 2610.17378](https://arxiv.org/abs/2610.17378)) | Readiness rules, weights not validated against outcomes; **weak–moderate** | Medium; ties to our currency-mismatch finding |
| Guest checkout; no forced sign-in or unnecessary required fields | VitalHound funnel attrition; our field tests (sign-in walls, required phone) | Observational, no agent-specific effect size; **weak–moderate** | High in practice; we must generate the effect data |
| Structured or API path (UCP endpoint, feed, MCP) | 14.8% → 29.2% → 38.9% ([arXiv 2410.16464](https://arxiv.org/pdf/2410.16464)); GUI agents use 130k–480k tokens per task ([arXiv 2508.13024](https://arxiv.org/html/2508.13024v1)) | Benchmark (WebArena, not live shops); **moderate** | Separate track; most relevant for non-Shopify merchants |
| Lean HTML / Markdown negotiation | Markdown cuts tokens up to 80%; 31% fewer tokens in Cloudflare's own docs test (V) ([Cloudflare](https://blog.cloudflare.com/agent-readiness/)) | Vendor; **moderate for cost, unproven for success** | Report as cost metric |
| Agent-facing edge version (AX layer) | +170% completion (V, Ora); +85% citations (V, Scrunch, confounded); +~30% accuracy for an agent-oriented page ([arXiv 2603.10700](https://arxiv.org/abs/2603.10700)) | Mostly vendor; **weak–moderate** | Use as a "fix preview" tool, not a core claim |
| Product feeds (Merchant Center, ACP feed, Shopify Catalog) | Main channel into ChatGPT / AI Mode discovery ([OpenAI](https://openai.com/index/powering-product-discovery-in-chatgpt/)) | Structural; no uplift A/B | Check presence and parity, not "uplift" |
| schema.org JSON-LD alone | d = 0.18 ([arXiv 2603.10700](https://arxiv.org/abs/2603.10700)); no effect in Ora test; GPT-4 writes >40% incorrect schema ([Semantic Web journal](https://journals.sagepub.com/doi/10.1177/22104968251382172)) | Controlled; **evidence of small or no effect** | Keep for discovery and **parity**, not as a success lever |
| llms.txt | 97% get zero AI-crawler requests ([auxfirst](https://auxfirst.com/news/llms-txt-evidence.html)); no effect in Ora test; zero fetches in our 64-day honeypot | Independent + our logs; **strong evidence of no effect** | **Drop from score** |
| /.well-known agent.json, mcp.json, agent cards | MCP Server Cards plus API Catalogs on fewer than 15 of the top ~200k domains ([Cloudflare](https://blog.cloudflare.com/agent-readiness/)); zero fetches in our logs | **No demand evidence** | **Drop from score**, show as info only |

---

## UCP spread through Shopify; other standards barely exist on retail sites

Adoption numbers vary 10× depending on sample and method. Always distinguish **supply** (a site publishes it) from **demand** (agents actually use it).

### UCP

On the supply side, UCP has real reach:

- Cloudflare Radar found a UCP manifest on **22.1% of e-commerce domains** (4.7% of 115k popular domains overall), but ACP on only 32 sites (Nov 2026, secondary source) ([TechnologyChecker](https://technologychecker.io/blog/agentic-commerce-statistics-insights)).
- **22.5%** of the Digital Commerce 360 top 1,000 retailers had a live UCP endpoint ([ppc.land](https://ppc.land/only-26-sites-have-implemented-ucp-and-the-big-names-arent-among-them/)).
- VitalHound counts **34% of retail sites** ([VitalHound](https://vitalhound.com/research/ai-shopping-readiness)).

This is a platform effect. In one barometer, **58 of 64 valid UCP merchants run on Shopify** ([agenticcommerceprotocol.info](https://agenticcommerceprotocol.info/analysis/ucp-adoption-platform-effect)). Shopify turned Agentic Storefronts on by default on 24 March 2026 ([Shopify via sanbi.ai](https://www.shopify.com/news/agentic-commerce-momentum)).

On the demand side, Google uses UCP for agentic checkout in AI Mode and Gemini, and for Universal Cart, which launched in the US on 15 Oct 2026 ([Google](https://blog.google/products-and-platforms/products/shopping/universal-cart-launch/)). Access requires Merchant Center, a waitlist and Google approval ([Google Developers](https://developers.google.com/merchant/ucp)). Validated endpoints answer in a median **156 ms**, and agents reportedly abandon after about 2 s ([ucpchecker](https://ucpchecker.com/blog/google-universal-cart-ucp)). That makes latency a cheap, objective check.

### ACP

OpenAI said on 24 March 2026 that Instant Checkout "did not offer the level of flexibility" it wanted. ACP now carries feeds for discovery, and purchases complete on the merchant's own checkout ([OpenAI](https://openai.com/index/powering-product-discovery-in-chatgpt/)). Before the reset, only about 30 Shopify merchants were live (Forrester via secondary source, unverified) ([hypotenuse.ai](https://www.hypotenuse.ai/blog/chatgpts-instant-checkout-the-next-phase-of-agentic-commerce)).

This matters more than any protocol. ChatGPT shoppers now land on the merchant's own site, often in an in-app browser. **The merchant's own flow and bot rules decide the conversion.**

### MCP and well-known files

Across the broad web, Ora found MCP endpoints on 34% of sites but spec-grade ones on only 3% ([Ora blog](https://www.ora.ai/blog/state-of-agent-readiness-2026)). On retail sites specifically, **only one retailer (On) has a live MCP endpoint** in VitalHound's 963-site set. Cloudflare found MCP Server Cards plus API Catalogs on fewer than 15 of the top ~200k domains ([Cloudflare](https://blog.cloudflare.com/agent-readiness/)). Shopify and PayPal (WebMCP) provide MCP at the platform level, not the merchant level.

### Web Bot Auth

Web Bot Auth is now the identity layer under Visa TAP and Mastercard Agent Pay ([Cloudflare](https://blog.cloudflare.com/secure-agentic-commerce)). Cloudflare, Akamai, AWS WAF, Vercel and HUMAN verify it. But Cloudflare, Akamai and HUMAN reportedly need a manual allowlist rule ([WorkOS](https://workos.com/blog/web-bot-auth-identify-ai-agents)). The IETF draft status is reported inconsistently ([tomcn.uk](https://tomcn.uk/news/2026-10-26-web-bot-auth-vs-visa-tap-mastercard-agent-pay)), and no source counts how many agents actually sign.

### Adoption summary

| Standard | Supply (who publishes) | Demand (who consumes) | Read-out |
|---|---|---|---|
| **UCP** | 22.1% of e-commerce domains (Radar, 2ND); 22.5% of top 1,000 US retailers; 34% retail (VitalHound); 6,540 live domains (UCP Checker, May 2026); only 26 of 3M+ sites in May before the rollout ([ppc.land](https://ppc.land/only-26-sites-have-implemented-ucp-and-the-big-names-arent-among-them/)) | Google AI Mode, Gemini, Universal Cart (US, approval-gated); Copilot | Real, but **Shopify-driven**. Gap exists for non-Shopify merchants |
| **ACP** | 32 sites (Radar); 2 of 963, neither a retailer (VitalHound); 20.4% of 1,580 *self-selected* stores (V) ([Tru Commerce](https://trucommerce.ai/research/agentic-readiness-2026)) | ChatGPT discovery feeds; Copilot Checkout | Feed-based, opaque to outside scanners; checkout returned to merchant sites |
| **MCP (merchant)** | 34% present / 3% spec-grade broad web (Ora); 1 retailer (VitalHound); <15 server cards in top 200k (Cloudflare) | Coding agents; platform MCPs (Shopify, PayPal WebMCP) | **Speculative** for merchants |
| **llms.txt** | 48% (Ora), about 28% (Ahrefs), about 10% (SE Ranking), 46% of top retail brands (VitalHound). Samples differ | 97% of files get zero AI-crawler requests; zero fetches in our 64-day honeypot | **No measurable gain** |
| **schema.org** | JSON-LD on 43% of homepages (HTTP Archive 2025); Product JSON-LD on 0.77% of pages (2024) ([Web Almanac](https://almanac.httparchive.org/en/2024/structured-data)) | Shopping surfaces mostly ingest **feeds**; no primary statement from agent vendors on how much they weight JSON-LD | Discovery hygiene and parity source |
| **Web Bot Auth / TAP** | Verified by Cloudflare, Akamai, AWS WAF, Vercel, HUMAN, DataDome; IETF draft (U) | Visa TAP, Mastercard Agent Pay; Bedrock AgentCore signs (preview); signing by ChatGPT / Claude agents not verified | Strategic. Enforcement is manual, so misconfiguration is common |
| **Markdown negotiation / Content Signals** | 3.9% / 4% of top domains ([Cloudflare](https://blog.cloudflare.com/agent-readiness/)) | Claude Code, OpenCode and Cursor send `Accept: text/markdown` by default; shopping agents unknown | Cost lever, not a success lever |

---

## Revenue is real but small, and nobody can attribute it

**AI-referred human traffic.** Adobe reports AI-referred visitors converting **31% better** than other traffic over Holiday 2025 ([Adobe](https://news.adobe.com/news/2026/01/adobe-holiday-shopping-season)). It reports **68% better** on Black Friday 2026 (vendor, via eMarketer) ([eMarketer](https://www.emarketer.com/content/ai-traffic-on-cyber-monday-was-substantive-though-sales-impact-remains-unclear)).

The counter-evidence is real. Quantum Metric measured AI-referred visits converting at **3.01% against a 3.82% retail average** just before Cyber Monday 2026 ([CMSWire](https://www.cmswire.com/digital-experience/who-won-black-friday-conversions-ai-in-a-landslide/)). Adobe's own Cyber Monday baselines differ between outlets: "+72% vs non-AI" against "+64% vs organic search" ([Retail Brew](https://www.retailbrew.com/stories/ai-shoppers-more-likely-to-buy-on-cyber-monday)).

**Autonomous agents.** Agent traffic itself is tiny:

- Shopping agents peaked at **0.71% of retail traffic** on Cyber Monday ([aiagentsinfo](https://www.aiagentsinfo.com/reports/ai-shopping-agents-next-30-days)).
- Agents placed **0.16% of Black Friday orders** on the Iris platform ([Retail Brew](https://www.retailbrew.com/stories/ai-shoppers-more-likely-to-buy-on-cyber-monday)).
- Attentive found only 10% of AI-assisted purchases close inside the chatbot, and 60% of shoppers prefer to finish on the seller's site ([Attentive](https://www.attentive.com/state-of-ai-in-retail-2026)).

**Which agent to test with.** Cloudflare's 2026 Year in Review reports **Claude overtook ChatGPT among user-action AI agents in September and averaged about 50% of AI-agent requests in Q4** (secondary coverage; primary not opened) ([mlq.ai](https://mlq.ai/news/cloudflare-2026-radar-bots-made-up-60-of-web-requests-as-claude-reached-50-of-ai-agent-traffic/)). That supports using Claude in Chrome as our primary test agent.

**Attribution.** Attribution leaks. ChatGPT's `utm_source=chatgpt.com` is often stripped, so visits land in "Direct." In-chat orders have no site session at all ([Anatta](https://anatta.io/agentic-commerce/shopify/measurement/); [Shopify community](https://community.shopify.com/t/has-anyone-actually-seen-ai-referred-orders-chatgpt-shopping-in-their-shopify-analytics-yet/681884?page=2)). This is why first-party agent-session detection matters commercially.

**What the honest pitch sounds like:**

1. AI-referred shoppers are high-intent and growing.
2. Agents increasingly do the browsing for them, and Claude-driven sessions are now the largest share.
3. You can't see these agents in your analytics, and your firewall may be turning them away.
4. We show you where they fail and prove the fix worked.

"Agents will buy for you" belongs in the roadmap slide, not the ROI slide.

---

## Six gaps no funded player covers

1. **Measured e-commerce completion.** No funded vendor sells per-stage agent success rates, with repeated runs and confidence intervals, on the merchant's own store. Ora is closest and weights payments at 10% ([digidai](https://digidai.github.io/2026/12/03/assaf-elovic-ora-agent-ready-completion-test/)).
2. **Access by agent identity.** No published data splits blocking by whether the agent signs with Web Bot Auth. Do signed agents actually get through? Enforcement needs a manual rule, so "TAP-ready in name, blocked in practice" is likely common and testable.
3. **Per-property causal evidence.** Benchmarks publish failure taxonomies, not site-level ablations. No study toggles labels, popups or guest checkout on one shop and measures the change. Whoever publishes that owns the narrative.
4. **Closing the loop from scan to production.** Visibility vendors see answers. Log-based tools (Scrunch, Profound) see crawler hits, but non-JS log analytics cannot see whether an agent reached checkout or pay. Our JS tag plus server signals can.
5. **Data parity.** Nobody routinely reconciles the feed, JSON-LD, rendered page and what the agent actually reported for price, currency, stock, shipping and returns. Only 18 of 330 merchants had a decidable all-in total ([arXiv 2610.17378](https://arxiv.org/abs/2610.17378)). Our currency-mismatch finding is a live example.
6. **Non-Shopify protocol enablement.** Shopify stores are unblocked and get UCP by default. Non-Shopify stores on enterprise WAF stacks block 24% of the time and need plugins, waitlists and feed work ([VitalHound](https://vitalhound.com/research/ai-shopping-readiness); [Google Developers](https://developers.google.com/merchant/ucp)).

**Target customer.** The best-fit buyer is a **non-Shopify mid-market or enterprise retailer** (Salesforce Commerce Cloud, Adobe Commerce, custom builds) behind Akamai, Cloudflare, DataDome or HUMAN.

---

## Recommendations for uHoney: what to add, change and drop

**Positioning.** "We measure whether AI agents can buy on your store, show you where they fail, and prove the fix worked with your own traffic." That is defensible against free scanners, which only offer static checks. It is defensible against visibility trackers, which see answers rather than funnels. And it is defensible against Ora as long as we get commerce depth and production telemetry first.

**What to drop.**

- **llms.txt** and **/.well-known agent.json, mcp.json and agent-card** checks should go to "informational, 0 points." Three independent signals show no consumption: Ahrefs, Ora's controlled test, and our own honeypot. Scoring them sells customers work with no gain and undermines our "real gain" claim.
- **Single-run pass/fail verdicts.** Single runs swing by 2–6 points even at temperature 0 ([arXiv 2602.07150](https://arxiv.org/html/2602.07150v1)).
- **"What to fix first" ranked by rubric points.** Points are our invention. Funnel impact is the customer's money.

**What to change.**

- **Re-weight the 8-category rubric** in proportion to evidence strength. Access and checkout completion should dominate; files and markup should be small. Say publicly why we differ from Ora's 10% payments weight.
- **Treat JSON-LD as a parity source, not a success lever.**
- **Make scans scheduled and API-triggered instead of manual.** Before/after proof and ongoing monitoring both require it.

### Prioritized roadmap

| # | Recommendation | Why (evidence) | How it becomes measurable | Priority / effort |
|---|---|---|---|---|
| 1 | **Repeated, automated journeys with statistics.** ≥5 runs per task (10 for demos); deterministic success checks (cart contents, total, variant read from page or API) instead of an LLM judge; report pass@1 ± 95% CI, pass^k, first failure stage, steps, tokens, $ and seconds per stage; version-stamp agent and model | Run variance 2–6 points ([arXiv 2602.07150](https://arxiv.org/html/2602.07150v1)); LLM judges inflate results ([arXiv 2504.01382](https://arxiv.org/html/2504.01382v4)) | Every finding carries "x/n runs failed at stage S" and a CI; before/after is a two-proportion test | **P0**; medium |
| 2 | **Access matrix across four identities.** Our declared bot user agent, declared headless browser, **Web Bot Auth–signed uHoney agent** (our own key directory), and a user-present real browser. Test home, PDP, cart and checkout; record status code, challenge type and which vendor issued it. Do not spoof third-party user agents | 20% retail blocked at the WAF; 27 of 50 blocked before checkout; signed-vs-unsigned data missing in the market ([VitalHound](https://vitalhound.com/research/ai-shopping-readiness); [arXiv 2610.17378](https://arxiv.org/abs/2610.17378)) | Reachability rate per profile per stage; fix = vendor-specific allowlist rule; re-test shows the change. Effects are binary and large, so they show at demo scale | **P0**; medium |
| 3 | **Re-weight the rubric and rank fixes by funnel impact.** Impact = (share of failed runs attributable to the finding) × (stage depth) × (the merchant's agent-session volume at that stage, from telemetry) | Points don't map to outcomes; checklist items like llms.txt show no effect | "Fix X recovers ~k of n failed runs"; estimated agent sessions per month recovered (labelled as an estimate) | **P0**; low |
| 4 | **Close the loop with detection telemetry.** Report real agent sessions per funnel stage (PDP → cart → checkout → pay) split into verified / claimed / spoofed, before and after fixes. Add referrer + UTM + click-ID capture on landing, and a separate row for protocol or in-chat orders | Attribution leaks ([Anatta](https://anatta.io/agentic-commerce/shopify/measurement/)); log tools can't see checkout | Production KPIs: agent checkout-reach rate, agent pay-reach rate, AI-referred conversion, compared pre/post. **This is the "real gain" proof** | **P0–P1**; medium (we have the pieces) |
| 5 | **Second agent mode.** Add a DOM/accessibility-tree agent (e.g. Browser Use or Playwright-based) and a screenshot-only computer-use agent next to Claude in Chrome. Show where they diverge | Agents relying on vision vs the accessibility tree fail differently (WebMall, SusBench, TrickyArena) | Success per agent; "fails only for screenshot agents" points to popups and visual clutter, "fails only for DOM agents" points to unlabelled controls | **P1**; medium |
| 6 | **Flow-element accessibility audit.** Accessible name, role and state for search, filters, sort, variant selector, quantity, add-to-cart, checkout fields and error messages; flag div-buttons; native HTML first | WebMall's accessibility-tree dependence; WCAG overlap ([SitePoint](https://www.sitepoint.com/how-ai-agents-are-making-accessibility-a-business-critical-development-priority/)) | Count of unlabelled critical controls → 0; linked to success change in the uChoco ablation | **P1**; low–medium |
| 7 | **Data parity check.** Sample N PDPs; compare feed vs JSON-LD vs rendered page vs agent-reported price, currency, availability, variants, shipping and returns; check whether the all-in total is decidable before payment | Only 18 of 330 merchants have a decidable total ([arXiv 2610.17378](https://arxiv.org/abs/2610.17378)); our currency-mismatch finding | Mismatch rate per field; "agent quoted the wrong price in k/n runs" | **P1**; medium |
| 8 | **Token and latency cost per stage**, plus Markdown and server-rendering checks | Median retail homepage 193k tokens ([VitalHound](https://vitalhound.com/research/ai-shopping-readiness)) | Tokens and $ per completed task, before and after | **P1**; low |
| 9 | **Protocol track for non-Shopify merchants.** Validate `/.well-known/ucp` schema, capabilities and latency against the ~2 s threshold; check feed presence (Merchant Center, ACP feed via Stripe or Salesforce, Microsoft Merchant Center, PayPal Store Sync). Separate "merchant-controllable" from "program acceptance (waitlist)" | UCP is gated and Shopify-driven ([Google Developers](https://developers.google.com/merchant/ucp); [ucpchecker](https://ucpchecker.com/blog/google-universal-cart-ucp)) | Pass/fail per channel; endpoint p50 latency | **P1**; low (table stakes) |
| 10 | **Fix preview.** On staging, or on the merchant's domain with consent, apply fixes through an edge Worker (allowlist, popup suppression, label injection, server-rendered price) and re-run before any developer work | Ora and Scrunch already use edge layers; "simulate before go-live" is Ora's pitch | Simulated after-success with CI; later confirmed by a real deploy plus telemetry | **P2**; high |
| 11 | **Public "Agent Checkout Index."** Quarterly funnel benchmark of about 100–500 retailers using a declared, signed identity, stopping before payment, at a low request rate | The VitalHound and Ora reports are the market's main lead magnets | Leaderboard, press, inbound | **P2**; medium |
| 12 | **Publish the uChoco ablation results** (see demo) as the first per-property effect data | Gap #3: no public site-level ablation exists | Effect size per defect with CIs | **P1**; low |

### Packaging and pricing (hypothesis to test)

Market prices fall into three bands:

- free to $199 Shopify apps and scanners ([Shopify App Store](https://apps.shopify.com/agentic-commerce-readiness));
- $250–$800/mo mid-market trackers;
- $30K–$500K/yr enterprise ([shila.so](https://shila.so/blog/profound-pricing); [meev.ai](https://meev.ai/reviews/bluefish-ai)).

A natural structure for us:

1. **Free static plus access check** as the lead magnet. Static checks are a commodity, so give them away.
2. **Paid one-off "Agent Journey Audit"**: repeated journeys, access matrix, parity and a ranked fix list.
3. **Monitoring subscription** that bundles scheduled journeys with detection telemetry and before/after reporting.

Price points within those bands are unvalidated. Test them in pilots.

---

## Demo design: a controlled before/after that ends on the prospect's store

The demo has to prove three things a free score cannot: agents really fail here, this specific fix caused the recovery, and we can see the same thing in your production traffic. The plan uses uChoco, which we control (Stripe test mode, our detection tag already installed), as a laboratory. It then switches to a pre-run baseline on the prospect's own store.

### Before/after method

**On uChoco.** Build feature flags for the five defects our field tests actually found:

1. a WAF-style bot challenge on cart and checkout;
2. a forced sign-in wall;
3. a required phone field with strict validation;
4. sizes revealed only after "Add";
5. a currency mismatch between JSON-LD and the visible price.

Optionally add a sixth: a newsletter popup on the PDP.

Run one fixed core task: "buy a 12-piece dark-chocolate box, size M, ship to a given address, stop at the payment confirmation in test mode." Run it in seven conditions: all defects on, each defect alone turned off (five conditions), and all off. Use **10 runs per condition** with deterministic checks: correct variant in cart, correct total, payment page reached.

Planted access and sign-in defects are close to binary (expected 0/10 vs 9/10), so 10 runs give a decisive Fisher exact test. With n = 100, a proportion near 50% still has a ±10-point CI, so small effects like single label fixes won't show at demo scale. We should only claim effects big enough to survive. The same runs give us publishable effect sizes (roadmap item 12).

**On the prospect's store.** Run beforehand. Use five tasks (find by attribute, choose variant, apply filter, add to cart, reach checkout with total visible) × 5 runs × 2 agent modes, plus the access matrix. Repeat on one competitor. Stop before payment and use our declared, signed identity. The "after" comes later: from their staging environment, from the edge fix preview with consent, or from production telemetry after deployment.

### Script (about 20 minutes)

| Act | What is shown | Metric on screen |
|---|---|---|
| 1. Stakes (2 min) | Adobe AI-referral conversion (labelled vendor, with Quantum Metric's counterpoint); Claude about 50% of AI-agent requests in Q4 (Cloudflare, secondary); 27 of 50 top US stores block agents before checkout | Three numbers, each with its source |
| 2. "Your analytics can't see this" (3 min) | uChoco detection dashboard live: our **signed** scan agent appears as *verified*; a spoofed-UA replay appears as *spoofed*; sessions tagged by funnel stage | Verified / claimed / spoofed counts; stage reached |
| 3. Baseline (4 min) | Pre-recorded replays of 10 runs with all defects on; funnel chart; first-failure stage per run; the agent quoting the wrong currency | **0/10 completed**; failure distribution by stage; median steps and tokens |
| 4. Fixes ranked by impact (3 min) | Findings with evidence (screenshot, DOM snippet, HTTP 403 and challenge vendor), each with "runs recovered when fixed alone" from the ablation | Per-defect recovery, e.g. "bot wall: +k/10"; CI shown |
| 5. After (3 min) | Side-by-side replay, defect vs fixed; funnel overlay; detection dashboard now shows agent sessions reaching *pay* | **x/10 completed** with CI; steps, tokens and seconds per task before vs after |
| 6. Your store (5 min) | Prospect's access matrix (which identity is blocked, where, by which vendor) and journey funnel, next to one competitor; top three fixes with the metric each will move | Reachability per profile; pass@1 ± CI per stage; "measure again after deploy with your telemetry" |

**Close.** End with a pilot offer: install the tag, fix the top issue, and we report agent checkout-reach before and after, from their own traffic.

### Cost

Published per-run costs for GUI shopping agents are **$0.23–$1.63, 130–470 s and 22–37 steps** ([arXiv 2508.13024](https://arxiv.org/html/2508.13024v1)). Those figures are from 2025 models, so measure our own Claude in Chrome cost per run first.

| Item | Runs | Cost | Wall-clock time if run one at a time |
|---|---|---|---|
| uChoco ablation (7 conditions × 10 runs) | 70 | **≈$16–115** | 2.5–9 h; run 5–10 sessions in parallel |
| Prospect pre-run (5 tasks × 5 runs × 2 agents), plus the same for one competitor | 100 | **≈$23–165** | 4–13 h |
| Full pilot (20 tasks × 5 runs × 2 agents × 2 conditions) | 400 | **≈$90–650** | 15–52 h |

**Where cost and risk actually sit.** Run costs are trivial against enterprise contract values. Engineering effort and legal exposure are the real costs: parallel orchestration, deterministic checkers, a signing key directory, and the consent process.

---

## Risks

**The causal chain from scan to revenue is unproven.** No public study ties any site change to agent revenue. Readiness weights in the best academic framework are not validated against outcomes ([arXiv 2610.17378](https://arxiv.org/abs/2610.17378)). Our telemetry-backed pilots are the mitigation. Until they deliver, every revenue number we show must be labelled an estimate.

**The market is small today.** Agents place well under 1% of orders (0.16–0.4%), and AI-referral conversion data is contested (Adobe vs Quantum Metric). Overclaiming would hurt credibility with exactly the analytical buyers we want.

**Competitors are converging.** The threats, roughly in order:

- Ora has $75M, a Shopify-commerce co-founder, real agent sessions and a "simulate fixes" loop. One product decision from Ora would compete with us directly.
- Cloudflare gives static scanning away and owns the edge.
- DataDome and HUMAN bundle agent trust free with bot protection and could add journey testing.

Our defensible combination is commerce-specific journeys plus first-party funnel telemetry plus identity classification. It needs to ship in months, not quarters.

**Agents and platforms keep changing.** OpenAI retired the Atlas guidance and, per secondary sources, Atlas itself in August 2026 ([OpenAI help](https://help.openai.com/en/articles/12627856)). It scaled back Instant Checkout after about six months. Results tied to one agent version go stale, so version-stamp every run and re-baseline quarterly.

**Measurement can mislead.** Run-to-run variance and LLM-judge inflation can fake both regressions and wins ([arXiv 2602.07150](https://arxiv.org/html/2602.07150v1); [arXiv 2504.01382](https://arxiv.org/html/2504.01382v4)). Use deterministic checks and report CIs.

**There is legal and terms-of-service exposure.** Amazon blocks third-party agents and has litigated over Comet. The Ninth Circuit vacated the preliminary injunction, but the dispute shows the risk ([TechCrunch](https://techcrunch.com/2026/09/21/metas-ai-agent-has-been-blocked-from-using-amazon-com/); [Ninth Circuit](https://cdn.ca9.uscourts.gov/datastore/opinions/2026/08/04/26-1444.pdf)). Running agents on non-customer stores, especially for a public index, needs these guardrails:

- a declared, signed identity;
- low request rates;
- respect for robots.txt;
- never completing a purchase;
- written consent for pilots and fix previews.

**Identity signals are weak.** Most sites don't challenge spoofed user agents (79.7%, secondary source), and agent signing coverage is unknown. Our verified / claimed / spoofed classification will carry uncertainty that we should disclose.

**Shopify stores offer less value.** Shopify stores are unblocked and get UCP by default, so value there shrinks to data quality and flow UX. Do not build the sales motion around Shopify SMBs.

**Fixing for agents can hurt human accessibility.** ARIA patches can degrade the experience for disabled users ([Roselli](https://adrianroselli.com/2025/10/openai-aria-and-seo-making-the-web-worse.html); [Tech Policy Press](https://techpolicy.press/the-web-is-being-made-accessible-for-ai-not-people)). Recommend native semantic HTML first.

### Flagged unverified or conflicting figures

These figures should not appear in sales material without a caveat:

- Ora's MongoDB results: "+25% recommendations" vs "+270% agent conversions."
- Profound's Series D (from a snippet).
- The "78% → 42%" accessibility study (paper not found).
- The "68% of sites have barriers" AgentLens figure.
- Cloudflare's reported September 2026 default-policy change.
- Adobe's "1 in 10 agent page visits hit an error" (Cyber Monday 2026).
- Cloudflare Radar's Claude ~50% share (secondary coverage).
- The ~30 live Instant Checkout merchants.
- OpenAI's 4% Instant Checkout fee.
- Web Bot Auth's IETF adoption date.
- Firmly's $15M Series A.

---

## Conclusion

The market has priced "being mentioned by AI" at billions and "being *buyable* by AI" at almost nothing. That is not because buyability doesn't matter. Nobody has yet measured it credibly. The evidence says the gains come from unglamorous plumbing: firewall rules that recognize signed agents, server-rendered prices, labelled controls, no popups, guest checkout, and decidable totals. The files that most scanners score barely register with real agents. A product that measures completion with statistical honesty, attributes each recovered run to a specific fix, and confirms it in production telemetry would be selling the only metric in this category that maps to revenue.

uHoney's advantage is structural rather than technical. Detection and journeys together let us be the first to show causal, per-property effect sizes on a real store. We can publish them from uChoco as the market's first ablation data, then repeat them on every pilot. If we do that before Ora or a bot-management vendor productizes commerce journeys, our "what to fix first" list becomes evidence-backed in a way no competitor's score can match.
