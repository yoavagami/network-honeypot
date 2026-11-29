# Combined summary: two commercial browser SDKs vs. uHoney

Sources (local only, never committed):
- `SDK/SDK_ANALYSIS.md`: Fingerprint Pro v4.1.6. IDs are `A*`, `B*`, `C*`, `D*`, `E*` and `P*`.
- `SDK/SDK 2/SDK_ANALYSIS.md`: Forter front-end SDK. IDs are `AG*`, `BH*`, `DV*`, `EN*`, `NW*`, `ID*` and `PR*`.

This file is a reading guide for both documents, written for one purpose: **detecting automation
and AI agents on uHoney's own pages**. It doesn't restate the vendors' code, keys or endpoints.

---

## 1. What each SDK is, in one line

| | Fingerprint Pro | Forter |
|---|---|---|
| Main job | Stable **device identity** (`visitor_id`) plus a bot verdict | **Fraud risk** at checkout: who is this, and is a human driving? |
| Where the intelligence lives | Almost all server-side; the client only collects | Split: heavy client-side logic, including a mouse model scored in the browser |
| Signal count | ~145 device and browser signals | 31 plug-in modules |
| Behaviour | **None** client-side | **Extensive**: event counts, coalesced events, pressure, mouse sampling, trajectory model |
| AI-agent specific | Classic automation only (Selenium, Phantom, CEF…) | **Named AI agents**: browser-use, Manus, Magnitude, Skyvern, Stagehand, Perplexity, Comet |
| Strongest idea to learn from | Consistency checks: **does the device tell the same story everywhere?** (iframe vs. top page, features vs. UA, canvas noise check on the server) | **Watch the agent as it acts**: traps that fire when an agent scans the DOM, plus physics-style input analysis |

The two are **complementary**. Fingerprint is good at "is the environment real and consistent?".
Forter is good at "is a human operating it, and which agent is it?". uHoney needs both.

---

## 2. Signal families, merged and deduplicated

Each row merges the overlapping IDs from both documents. **uHoney now** is today's state of
`apps/honeypot/static/app.js`.

### 2.1 Named-agent detection: near-zero false positives

| Family | IDs | uHoney now |
|---|---|---|
| DOM-scanner trap: a decoy element that inspects who calls it | AG2 | Missing |
| Content-script handshake: an extension answers a known message | AG3 | Missing |
| Injected globals and markers of agent frameworks | AG4, AG5, AG6, C1, C4 | Partial (shorter list) |
| Agent overlays and UI chrome in the DOM or CSS | AG1, AG7 | Partial (one selector) |

**Takeaway:** a hit is direct evidence and should map to a "proven" verdict, as Web Bot Auth does today.

### 2.2 Synthetic-input detection: catches agents we can't name

| Family | IDs | uHoney now |
|---|---|---|
| Trusted vs. untrusted event counts across ~40 event types | BH1, B22 | Partial |
| Coalesced pointer samples (real mice batch, CDP moves don't) | BH2 | Missing |
| Pointer pressure and type plausibility | BH3 | Missing |
| Mouse timing statistics (jitter, drops, evenness) | BH4 | Missing |
| Trajectory kinematics (speed, acceleration, jerk, curvature, deviation from a straight line) feeding a model | BH5 | Missing (we keep coarse counts only) |

**Takeaway:** compute the *features* in the browser and score on the server. Train **our own**
model on labelled `?lab=` runs; their model is neither needed nor wanted.

### 2.3 Environment integrity and lie detection

| Family | IDs | uHoney now |
|---|---|---|
| Native-function checks on ~40 APIs | B21, EN1 | Partial (few APIs) |
| Getter defined on the instance instead of the prototype | EN2 | Missing |
| Top page vs. fresh iframe disagreement | B24 | Missing |
| Main thread vs. Worker WebGL disagreement | DV2 | Missing |
| Engine features vs. claimed UA (a "Chrome" that isn't Chrome) | B17 | Missing |
| Canvas noise check (seeded pixels verified on the server) | B1 | Missing (plain canvas hash only) |
| Missing-feature count (stripped or headless builds) | C3 | Missing |
| Error-stack format class | B23 | Missing |

**Takeaway:** spoofing tools patch one context. Asking the same question in two places is cheap,
and very hard to fake consistently.

### 2.4 Headless, VM and cloud-browser tells

| Family | IDs | uHoney now |
|---|---|---|
| DRM key systems / Widevine presence | B9, DV4, EN3 | Missing |
| GPU: WebGL extensions, WebGPU adapter (software or fallback) | B2, B3, DV3 | Partial (renderer only) |
| Media devices: count and shape | DV5 | Partial |
| Speech voices, codecs, WebAuthn capabilities, Cast | B7, B8, B10, B11 | Missing |
| Storage quota / private mode | B16, EN4 | Partial (quota only) |
| JS heap limits | DV6 | Missing |

### 2.5 Stable device description, for clustering and not identity

Canvas, audio, fonts, text metrics, maths/CSS precision, screen, `userAgentData` high-entropy
values, keyboard layout (B4–B6, B15, B19, B20, DV1, DV7). Mostly present or easy to add. For
uHoney they serve as **cluster keys**: "these 40 sessions are the same cloud-browser image".

### 2.6 Network

| Family | IDs | Note |
|---|---|---|
| Resource-timing diagnostics | NW1 | Cheap. Useful for proxy and distance mismatches. |
| WebRTC IP vs. HTTP IP | D1 | Needs our own STUN/TURN server. Keep **only a boolean or a hash**, never the raw IP. Optional, later. |
| Text/plain beacon with no preflight | D2 | We already do this. |

### 2.7 Identity and persistence

First-party ID kept in a cookie plus local storage (E1, E2, ID1), a per-tab ID (ID2), and a
proof-of-work token (ID3). uHoney has `hp_visitor` (cookie only, 365 days) and a page-load ID.

---

## 3. What we deliberately don't take

| Item | Why |
|---|---|
| **EN6**: the Safari WebAuthn side channel | A cross-site tracking technique, not a bot signal. |
| **NW2**: rotating hostnames and alternative DNS to get past blockers | Evades user choices. uHoney serves first-party from its own origin, which is enough. |
| **B12** geolocation coordinates | Too intrusive. Keep permission *states* only. |
| Raw WebRTC IPs | Keep a mismatch flag or hash only. |
| Their code, string tables, model, RSA/AES keys and API key | Licensing and ethics. Everything here can be rebuilt from public browser APIs. |
| Heavy obfuscation of our collector as "security" (P1–P3, PR1–PR3) | At most light hiding of the marker list. The real defence is server-side consistency checks. |
| Private Access Tokens (EN5) | Useful but a separate project (a Privacy Pass issuer). Parked. |

---

## 4. Second pass: checks and corrections

After the first draft I went through both analyses again. Confirmed or corrected:
- **B1:** the canvas noise test is verified **on the server** from a seed and the pixels read back.
  Plan it that way, not as a client-side check.
- **EN6:** confirmed as a tracking channel, not a passkey probe. Excluded.
- **B12:** geolocation is read only when permission is already granted. We still don't collect it.
- **Cookies:** Forter's `forterToken` (400 days) and Fingerprint's `_vid_` on the registrable domain.
  We only need first-party `hp_*` cookies on `uhoney.shop`.
- **BH5:** the vendor model's second layer is undecoded. That doesn't matter, because we train our
  own model. Only the *feature types* carry over.
- **Overlap check:** canvas, WebGL, media devices, storage and `userAgentData` appear in both SDKs
  and are merged above, so nothing is counted twice in the plan.
- **Gaps in both vendors that uHoney already covers:** server-side TLS/H2 fingerprints, header order,
  Web Bot Auth, agent IP ranges, DOM-artifact mutation observer, shop-journey context. Our moat is
  **combining edge, page and journey**, which neither client SDK does alone.

---

## 5. Priorities that follow from this

1. Named-agent probes (2.1): biggest precision gain, smallest effort.
2. Synthetic-input features (2.2): covers unnamed CDP/Playwright agents.
3. Consistency and lie checks (2.3), plus headless tells (2.4).
4. A versioned payload schema, server-side derivation and scoring, and dashboard views.
5. Our own trajectory model, trained on lab runs.

The full implementation plan is in `DEVICE_SDK_UPGRADE_PLAN.md`.
