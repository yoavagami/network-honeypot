# uHoney integration changelog

The agent file and the developer guide are versioned by URL (`/integrate/v1/agent.md`). Breaking changes get a new
version path; additions are listed here.

| Date | Change |
| --- | --- |
| 2026-11-15 | v1 published: tag, `/v1/collect`, `/v1/assess`, `/v1/feedback`, `/v1/assessments/{id}`, `/v1/integration/status`, `assessment.updated` and `checkout.agent_started` webhooks. |
| 2026-11-27 | **Changed:** `decision` is the only verdict field. `suggested_action` (`allow` / `review` / `challenge`) is removed from assessments and webhooks; use `decision` (`allow` / `confirm` / `block`). The helpers save `uhoney_decision` and no longer `uhoney_action`. Merchant policies set a decision per situation, now including spoofed agents. |
| 2026-11-27 | `/v1/assess` accepts optional cart detail (`order.items`, `order.shipping` with a hashed address, `order.payment.method`) and `intent_ref`, and returns `decision` (`allow`, `confirm`, `block`), `legitimacy`, `intent` and `evidence_id`. The default policy never returns `block`. The helpers pass the cart detail through and save `decision`. |
| 2026-11-29 | Tag 1.2.0: recognises agent markers carried as element attributes (e.g. Comet's controlled-tab indicator), sends a page report about 3 s after the first activity, and re-sends the previous page's report from the next page when the leave-page report was lost. No new data is collected. |
| 2026-11-29 | Test runs: create a signed test-run link in the dashboard (Visits → Test runs) and open it on your site; its visits, orders and outcomes are labelled. The tag (1.1.0) keeps the link in a first-party cookie `uhoney_lab` until it expires. `/v1/assess` accepts an optional `lab` (that cookie's value), used only when the tag's beacons carried no run. |
| 2026-11-20 | Helpers published as files: `/integrate/v1/uhoney.mjs`, `/integrate/v1/uhoney.php`. The agent file lists every file that exists and uses `XXXX` for placeholders. `llms.txt` is also at `/integrate/llms.txt`. |
| 2026-12-21 | Tag 1.2.1: a test run follows the browser tab its link was opened in. The `uhoney_lab` cookie now lasts only until the browser closes, and the tag no longer reads a run back from it, so a run link opened once can't label later shopping in other tabs. `/v1/assess` uses the forwarded `lab` only when no beacon of the session arrived. Merchants can delete the cookie after the order. |
