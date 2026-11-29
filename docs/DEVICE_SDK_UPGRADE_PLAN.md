# Plan: uHoney Device and Behaviour SDK v2

> **Superseded** by `SDK_V2_IMPLEMENTATION_PLAN.md` (2026-11-13), which corrects several points
> here (§3 of that file) and tracks implementation. Kept for its feature ID references.

Based on `SDK_COMBINED_SUMMARY.md`. The feature IDs (AG2, BH4, B24…) refer to
`SDK/SDK_ANALYSIS.md` and `SDK/SDK 2/SDK_ANALYSIS.md`.

**Goal:** turn today's collector (`apps/honeypot/static/app.js`, "Meridian client bundle", kinds
`fp` and `behavior`) into a versioned first-party SDK that answers three questions for every visit:
1. **Which agent is this?** Named-agent probes.
2. **Is a human driving the input?** Input physics plus our own model.
3. **Is the environment real and consistent?** Lie checks, and headless or VM tells.

Each answer flows into the database, the score, the dashboard and the lab loop.

**Ground rules:**
- Written from scratch, using public browser APIs only.
- No vendor code, keys, model or endpoints.
- No cross-site tracking, blocker evasion, geolocation coordinates or raw WebRTC IPs.
- No typed values. Keystrokes stay as timings and counts, as today.

---

## 0. Architecture at a glance

```
browser                              honeypot (Fastify)                      Postgres                     admin
───────                              ──────────────────                      ────────                     ─────
/assets/app.js (v2)
  core: ids, send queue, timeouts
  modules ─┬ fp        (once)  ───►  POST /api/v1/rum ─► validate (zod) ─► client_signals (raw, v2)
           ├ integrity (once)        per-kind limits     derive.ts ───────► device_profiles (1/page load)
           ├ probe     (on hit)      seed check (B1)                        motion_packets (features)
           ├ behavior  (15 s)                                               device_clusters (view)
           └ motion    (packets)
                                     agentScore.ts (new signals) ◄────────── admin-api /api/agents/*
                                                                             /api/devices, /api/lab/coverage
                                                                                        │
                                                                              Agents · Visit · Devices ·
                                                                              Lab coverage · Model
```

---

## 1. Collector (`apps/honeypot/static/app.js` → SDK v2)

### 1.1 Structure

- Keep **one served file** at `/assets/app.js`, in ES5 with no runtime dependencies, so old and
  odd browsers still report.
- Author it as modules in `apps/honeypot/sdk/src/*.js`. A small build step
  (`npm run build:sdk`, esbuild, IIFE, minified) writes `static/app.js` with a
  **version string** (`SV = "2.0.0"`) and a content hash.
- Core (`core.js`):
  - Page-load ID (as today).
  - A **tab ID** in `sessionStorage` (ID2).
  - The visitor ID mirrored from `hp_visitor` into `localStorage` (E2). It's restored only on
    *our* origin.
  - A send queue capped at 15 sends; `sendBeacon` with a `fetch` keepalive fallback, as today.
  - `withTimeout` on every module.
- **Uniform result format (P4/PR4):** every check returns `{s, v}`.
  - `s = 0` ok, `-1` not supported, `-2` blocked or denied, `-3` timeout, `-4` threw.
  - A check that throws or is blocked is itself a signal.
- **Budget:**
  - The fingerprint starts at `load + 1.2 s` (as today), run in `requestIdleCallback` chunks.
  - Total CPU under 50 ms on a mid-range laptop.
  - File under 35 KB gzipped.
- **Light hiding (PR1):** keep the marker list in a small XOR'd table, only so it can't be grepped.
  It isn't a security boundary; the server checks plausibility.

### 1.2 New and extended modules

| Module | Beacon kind | Contents (IDs) | Sent |
|---|---|---|---|
| `probes.js` | `probe` | **AG2** decoy-input `getAttribute` stack trap (looks for `isInteractiveElement` and similar DOM-scanner names), **AG3** `__agentAction__` ping/answer, **AG4–AG6** polled globals (`__magnitudeShadowDOMAdapterInjected`, Skyvern's five functions, `__stagehandInjected`), **AG1** full `pplx-agent-*` selectors, **AG7** Comet `--sidecar-*` CSS variables, **C1** the full automation-globals list plus the ChromeDriver name regex | Immediately on the first hit, plus a summary at 10 s |
| `integrity.js` | `integrity` | **EN1** native-check over ~40 APIs, **EN2** instance-vs-prototype getters, **B24** top page vs. fresh iframe (navigator and screen fields), **DV2** main thread vs. Worker `OffscreenCanvas` WebGL vendor and renderer, **B17** feature-implied engine vs. UA, **B22** `isTrusted` type, **B23** error-stack format class, **C2** `webdriver` true/false/null/undefined, **C3** missing-feature count | Once |
| `env.js` (inside `fp`) | `fp` | **B9/DV4** EME key-system support (Widevine, PlayReady, ClearKey, FairPlay; support flags only), **B2** WebGL extension bitmask, **B3/DV3** WebGPU adapter (`isFallbackAdapter`, vendor, architecture, limits hash), **B7** voice hash and count, **B8** codec bits, **B10** WebAuthn `getClientCapabilities()` flags, **B16/EN4** storage quota, IndexedDB-Blob and OPFS behaviour → private-mode guess, **DV6** heap limit, **B15** keyboard-layout hash, **B6** maths/CSS precision, **DV1** text metrics, **NW1** our own resource timing | Once |
| `canvas.js` | `fp` | **B1** keep the existing hash and add a **noise check**. The server puts a seed in the page (`<meta name="hp-cs">` = HMAC(secret, request ID)). The script fills a 16×16 grid from a seeded PRNG, reads it back and sends `{seed, pixels}`. The server regenerates the grid and compares. | Once |
| `behavior.js` | `behavior` | Today's counters, plus **BH1** a `[trusted, untrusted]` split for ~40 event types, **BH2** coalesced-event histogram plus whether `pointerrawupdate` fires, **BH3** pressure/`pointerType` stats, **BH4** inter-sample timing stats (mean, sd, p10/p50/p90, drop ratio, jitter count, longest evenly spaced run, entropy) | Every 15 s and on `pagehide` (as today) |
| `motion.js` | `motion` | **BH5** packets of 50 `pointermove` samples → per-step speed, acceleration, jerk, angle, angular velocity, curvature and deviation from a straight line, aggregated (mean, sd, min, max, p50). **Features only, no raw paths.** Also click-approach features: the last 300 ms before each click (deceleration, overshoot, dwell). | Up to 20 packets per page load |

### 1.3 Removed, or never added

- Geolocation coordinates: permission states only, as today.
- WebRTC IP probing. A later, optional phase with our own STUN: a boolean only.
- The Safari WebAuthn side channel.
- Hostname rotation.

---

## 2. Ingestion (`apps/honeypot/src/routes/rum.ts` and new `src/sensing/client/*`)

1. **Kinds:** `KINDS = {fp, behavior, probe, integrity, motion}`.
   - Per-kind size caps: `fp` 32 KB, `motion` 16 KB, others 8 KB.
   - Per-page-load send caps, so one page can't flood the table.
2. **Validation:** a zod schema per kind in `src/sensing/client/schema.ts`, with `sv` (schema
   version) required from v2.
   - v1 payloads are still accepted and marked `sv = 1`.
   - Unknown fields are dropped. Every string is truncated, as today.
3. **Canvas seed check:** `src/sensing/client/canvasSeed.ts` recomputes the HMAC seed from the
   page's request ID and regenerates the grid. The result is `canvas_noise: none | noise | mismatch_seed`.
   A seed that doesn't match the HMAC means the beacon was forged.
4. **Derivation:** `src/sensing/client/derive.ts` runs at ingest and turns raw payloads into flags
   (`lie_flags[]`, `env_class`, `probe_agent`, `input_synthetic`, `device_hash`). The derived row
   goes to `device_profiles`, upserted on `page_load_id` as each beacon arrives.
5. **Plausibility checks:** these catch a forged beacon.
   - Claimed screen vs. viewport.
   - UA vs. `userAgentData`.
   - `devicePixelRatio` vs. the media queries.
   - Edge TLS family (`request_signals.ja4`) vs. the JS engine family.
   - A mismatch becomes a `beacon_inconsistent` flag.

---

## 3. Database: migration `packages/db/migrations/0012_device_sdk_v2.sql`

```sql
ALTER TABLE client_signals
  ADD COLUMN schema_version smallint NOT NULL DEFAULT 1,
  ADD COLUMN sdk_version    text,
  ADD COLUMN tab_id         text;
CREATE INDEX idx_client_signals_page_load ON client_signals (page_load_id);
CREATE INDEX idx_client_signals_kind ON client_signals (kind, created_at);

-- One row per page load: the derived, query-friendly view of everything the SDK said.
CREATE TABLE device_profiles (
  page_load_id    text PRIMARY KEY,
  created_at      timestamptz NOT NULL,
  updated_at      timestamptz NOT NULL,
  actor_id        uuid NOT NULL,
  session_id      uuid,
  visitor_id      text,
  lab_label       text,
  sdk_version     text,
  device_hash     text,      -- stable cluster key: GPU, fonts, voices, codecs, screen class, canvas, audio
  env_hash        text,      -- coarser: engine, OS, GPU class (groups the same cloud-browser image)
  env_class       text,      -- consumer | vm | headless | cloud_browser | unknown
  engine_claimed  text,
  engine_detected text,
  probe_agent     text,      -- browser-use | manus | magnitude | skyvern | stagehand | perplexity | comet | null
  probe_method    text,      -- AG2 | AG3 | ...
  lie_flags       text[] NOT NULL DEFAULT '{}',
  canvas_noise    text,
  private_mode    boolean,
  drm             jsonb,     -- {widevine, playready, clearkey, fairplay}
  input_synthetic real,      -- 0..1 heuristic from BH2–BH4
  motion_prob     real,      -- 0..1 from our motion model (null until trained)
  motion_model    text,      -- model version used
  data            jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX idx_device_profiles_created ON device_profiles (created_at);
CREATE INDEX idx_device_profiles_actor ON device_profiles (actor_id);
CREATE INDEX idx_device_profiles_device ON device_profiles (device_hash);
CREATE INDEX idx_device_profiles_env ON device_profiles (env_hash);
CREATE INDEX idx_device_profiles_lab ON device_profiles (lab_label) WHERE lab_label IS NOT NULL;
CREATE INDEX idx_device_profiles_probe ON device_profiles (probe_agent) WHERE probe_agent IS NOT NULL;

-- Per-packet motion features: training data for our own model (no raw coordinates).
CREATE TABLE motion_packets (
  id           uuid PRIMARY KEY,
  created_at   timestamptz NOT NULL,
  page_load_id text NOT NULL,
  lab_label    text,
  seq          smallint NOT NULL,
  features     real[] NOT NULL,
  feature_set  text NOT NULL,   -- feature-order version, e.g. 'm1'
  score        real
);
CREATE INDEX idx_motion_packets_page_load ON motion_packets (page_load_id);
CREATE INDEX idx_motion_packets_lab ON motion_packets (lab_label) WHERE lab_label IS NOT NULL;

-- Our trained models: weights are served to the scorer, not the browser.
CREATE TABLE detection_models (
  version     text PRIMARY KEY,
  kind        text NOT NULL,     -- 'motion'
  feature_set text NOT NULL,
  trained_at  timestamptz NOT NULL,
  params      jsonb NOT NULL,
  metrics     jsonb NOT NULL,    -- AUC, precision/recall per lab label, FP rate on human runs
  active      boolean NOT NULL DEFAULT false
);

CREATE VIEW device_clusters AS
  SELECT env_hash, count(*) AS page_loads, count(DISTINCT actor_id) AS actors,
         count(DISTINCT visitor_id) AS visitors, min(created_at) AS first_seen, max(created_at) AS last_seen,
         mode() WITHIN GROUP (ORDER BY env_class) AS env_class,
         array_agg(DISTINCT probe_agent) FILTER (WHERE probe_agent IS NOT NULL) AS agents,
         array_agg(DISTINCT lab_label) FILTER (WHERE lab_label IS NOT NULL) AS lab_labels
  FROM device_profiles GROUP BY env_hash;

GRANT SELECT, INSERT, UPDATE ON device_profiles TO honeypot_role;
GRANT SELECT, INSERT ON motion_packets TO honeypot_role;
GRANT SELECT ON detection_models TO honeypot_role;
GRANT SELECT ON device_profiles, motion_packets, detection_models, device_clusters TO admin_api_role;
```

- **Ingestion queue:** add `device_profiles` (upsert) and `motion_packets` to `src/ingestion/queue.ts`.
- **Retention:** the raw rows in `client_signals` and `motion_packets` keep lab-labelled rows
  indefinitely. Others go after 180 days, via a cleanup job next to the existing ones.

---

## 4. Scoring (`packages/detection/src/agentScore.ts`)

New evidence on `VisitEvidence.client`: `profiles: DeviceProfile[]`. The weights are starting
points, to be tuned on lab runs.

| Signal | Group | Weight | Fires when |
|---|---|---|---|
| `agent_probe` | proof | **9 → finish 0.98** | `probe_agent` set (AG1–AG7). Same path as today's `agent_dom_marker`. |
| `automation_globals` | browser | 2.5 | A full C1 match. |
| `lie_detected` | browser | 1.2 + 0.4 per extra flag (max 3) | `lie_flags` contains iframe, worker or engine mismatches. |
| `headless_env` | browser | 2.0 | No EME key systems on a "Chrome" UA, plus a C3 count ≥ 3 or a fallback/SwiftShader GPU. |
| `vm_env` | network | 0.6 | `env_class = vm` (software GPU, no media devices, battery 100% / ∞). Weaker alone; stacks with `datacenter_ip`. |
| `canvas_noise` | browser | −0.3 | Noise present. Privacy browsers are mostly human, so this pushes slightly towards "not an agent" unless other signals fire. |
| `beacon_forged` | browser | 2.0 | HMAC seed mismatch, or `beacon_inconsistent`. |
| `synthetic_input` | behavior | 0–2.5 (scaled) | `input_synthetic ≥ 0.6` with enough samples. |
| `motion_model` | behavior | logit of `motion_prob`, capped at ±3 | Once a model is active. |
| `human_input` | behavior | −1.5 | Many coalesced samples, natural timing jitter and click approach on ≥ 3 packets. Today the score rarely has strong evidence *for* "human". |
| `known_cluster` | network | 1.0 | The `env_hash` has previously been seen with a lab label or a proven agent. |

- `AGENT_KIND` maps the probe agents: browser-use, Skyvern, Magnitude and Stagehand →
  `browser_automation`/`in_browser_agent`; Manus, Comet and Perplexity → `in_browser_agent`.
- New score `reasons` texts follow the current tone ("the page's decoy field was read by
  browser-use's element scanner").
- Rescoring history stays instant, because the scorer stays pure.

---

## 5. Admin API (`apps/admin-api/src/routes/`)

| Route | Change |
|---|---|
| `agents.ts` `/api/agents/visits` and `/:id` | Join `device_profiles` per visit. Return `profiles`, `probe`, `lieFlags`, `envClass`, `motion` summaries. |
| new `devices.ts` `GET /api/devices` | `device_clusters` with filters (env class, agent, lab label, date). |
| `GET /api/devices/:envHash` | Page loads, actors and verdict mix for one cluster, plus the field diff vs. a typical consumer profile. |
| new `lab.ts` `GET /api/lab/coverage` | For each `lab_label` × signal: did it fire? This is the detection-coverage matrix. |
| `GET /api/models`, `POST /api/models/:v/activate` | List the trained models and their metrics. Activate is **superadmin only** and audited in `admin_audit_log`. |

---

## 6. Dashboard (`apps/admin-web/src/pages/`)

1. **AgentsPage:**
   - New columns: **Probe** (agent badge), **Env** (consumer, VM, headless, cloud), **Input**
     (human-like, synthetic, unknown).
   - Filters for each.
2. **AgentVisitPage:** new sections between "Browser (page script)" and "Behavior".
   - **Agent probes:** which probe fired, when (ms after load), and the method (e.g. "decoy field
     read by an element scanner").
   - **Integrity and lies:** a table of the checks (native functions, iframe, worker, engine vs. UA)
     with ✓/✗, and the mismatched values side by side.
   - **Environment:** DRM, GPU/WebGPU, media devices, voices, private mode and canvas noise, with
     the inferred `env_class`.
   - **Input physics:**
     - a speed/acceleration histogram;
     - coalesced-events histogram;
     - timing-jitter gauge;
     - per-packet `motion_prob` sparkline;
     - click-approach summary.
3. **New DevicesPage:** cluster list (env hash, page loads, actors, agents, lab labels, first and
   last seen). A drill-down shows the cluster's sessions and the fields that make it unusual.
4. **New LabCoveragePage:**
   - A matrix of lab runs (`claude-chrome-*`, `chatgpt-agent-*`, `browser-use-*`, human control
     runs) × signals, coloured where a signal fired.
   - The final bucket per run.
   - Shows at a glance which agents we catch, how, and where the false positives come from.
5. **New ModelPage** (superadmin):
   - model versions with AUC, precision and recall per label, and the false-positive rate on human
     control runs;
   - the activate button.

---

## 7. Lab, training and evaluation loop

1. **Ground truth:** keep `?lab=<label>` (cookie `hp_lab`). Add a naming convention:
   `<agent>-<scenario>-<n>`, plus `human-<browser>-<n>` for control runs by us.
2. **Run matrix (per release):**
   - **Agents:** Claude in Chrome, ChatGPT agent mode, Gemini agent, Perplexity Comet, browser-use
     (local), Skyvern, Stagehand, Playwright/Puppeteer headless and headed, plain `curl`/`httpx`.
   - **Humans:** Chrome, Safari, Firefox, Brave (canvas noise), Edge, iOS Safari, Android Chrome,
     and one with a privacy extension.
   - **Flow:** home → product → cart → checkout → Stripe test payment.
3. **Training:**
   - `scripts/train-motion-model.ts` reads `motion_packets` with lab labels and trains a small
     gradient-boosted or logistic model (feature set `m1`).
   - It holds out by **run**, not by packet, and writes `detection_models` with its metrics.
   - The weights stay **server-side**. The browser only sends features.
4. **Gate:** a model can be activated only if the false-positive rate on human control runs is
   under 2% and recall on agent runs beats the current heuristic.
5. **Report:** `scripts/lab-report.ts` prints the coverage matrix in markdown for the PR description.

---

## 8. End-to-end experience after the upgrade

1. A visitor or agent opens `uhoney.shop`. The page carries the canvas seed meta, and `/assets/app.js` v2 loads.
2. Within about 1 s:
   - the probes arm (decoy field, `postMessage` ping, polled globals);
   - the integrity checks run;
   - an agent that scans the DOM triggers `probe` straight away.
3. Behaviour and motion packets stream as the visitor browses and checks out (Stripe test).
4. The server validates, verifies the seed, derives a `device_profiles` row and stores the motion
   features.
5. Within seconds, the dashboard's **Agents** list shows the visit with its probe, environment and
   input badges.
6. **Visit** explains *why*:
   - "browser-use's element scanner read the decoy field";
   - "Worker GPU ≠ page GPU";
   - "no Widevine on Chrome 131";
   - "mouse timing too even".
7. **Devices** groups it with other page loads from the same environment image. **Lab coverage**
   shows whether this agent type is reliably caught. **Model** shows how the input model performs.

---

## 9. Phases

| Phase | Scope | Size |
|---|---|---|
| **1. Named agents** | SDK build step and versioning, `probes.js` (AG1–AG7, C1), the `probe` kind, `device_profiles` (probe columns), the `agent_probe` score, a Probe column and visit section | ~2–3 days |
| **2. Integrity and environment** | `integrity.js`, `env.js`, canvas seed check, derivation, lie, headless and VM scores, the Environment and Integrity sections, DevicesPage | ~4–5 days |
| **3. Input physics** | BH1–BH4 in `behavior.js`, `motion.js`, `motion_packets`, the `synthetic_input` and `human_input` scores, the Input physics section | ~3–4 days |
| **4. Lab loop and model** | Run matrix, LabCoveragePage, training script, `detection_models`, ModelPage and activation gate | ~4–5 days |
| **5. Optional** | Our own STUN for a WebRTC mismatch flag; Private Access Tokens via an issuer; porting the SDK as the first-party script for the merchant product | later |

**Tests in every phase:**
- unit tests for `derive.ts`, `canvasSeed.ts` and the new score signals in `packages/detection`;
- a Playwright fixture that loads the shop headless and headed and asserts which flags fire;
- the existing `test/shop.test.ts` must stay green;
- a manual run in real Chrome and Safari to check for false positives before each deploy.

**Deploy:** as today (`infrastructure/aws/deploy.sh`: migrations, then the compose build). The new
SDK version shows in `client_signals.sdk_version`, so v1 and v2 traffic can be compared side by side.

---

## 10. Risks and mitigations

| Risk | Mitigation |
|---|---|
| False positives on privacy browsers (Brave, Tor-like, extensions) | Canvas noise and lie flags weigh lightly alone. Human control runs are a release gate. |
| Agents adapt once they see our checks | The probes catch *behaviour* (DOM scanning, handshakes), not just names. Server-side consistency is the backstop. Light marker hiding only. |
| Collector cost on slow devices | Idle-time chunks, per-module timeouts, a CPU budget test in CI. |
| Data growth | Per-kind caps, packet cap, 180-day retention for unlabelled rows. |
| Accessibility of the decoy field | `aria-hidden`, `tabindex=-1`, off-screen and zero-size, removed after the check. It never receives focus or screen-reader attention. |
