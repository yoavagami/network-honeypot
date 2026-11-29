import type { AgentScore, VisitEvidence } from "./agentScore.js";
import { latestPerPage } from "./agentScore.js";

/**
 * Flat, numeric feature vector of one visit, for model training (dataset export). Built from the
 * same evidence the live scorer reads (scoreVisit), plus the scorer's own per-signal weights, so a
 * model trained on these sees exactly what the live scorer saw. Stored next to each scored visit
 * (merchant_visits.features, visit_scores.features) with FEATURE_VERSION.
 *
 * Only inputs: never the scorer's outputs (probability, bucket, agent, proven) or the run label.
 * Missing data is left out (absent key), never 0, so "not measured" stays distinct from "zero".
 * Bump FEATURE_VERSION whenever a feature's meaning changes.
 */
export const FEATURE_VERSION = "f1";

type Feats = Record<string, number>;

const num = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) ? x : typeof x === "boolean" ? (x ? 1 : 0) : undefined);
const put = (f: Feats, k: string, x: unknown) => { const n = num(x); if (n !== undefined) f[k] = Math.round(n * 1e6) / 1e6; };
const median = (xs: number[]) => { if (!xs.length) return undefined; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);
const std = (xs: number[]) => { const m = mean(xs); if (m === undefined || xs.length < 2) return undefined; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)); };
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);

/** Behaviour counters the page script reports per page (app.js `b`), summed over pages. */
const BEHAVIOR_COUNTERS = [
  "mouseMoves", "mouseDistance", "moveUntrusted", "clickCount", "pointerDowns", "mouseDowns", "keyDowns", "keyUntrusted",
  "inputWithoutKey", "hiddenInputs", "unfocusedInputs", "untypedTrusted", "untypedTrustedText", "untypedUntrusted", "autofilled",
  "pastes", "copies", "scrolls", "scrollUntrusted", "wheels", "touches", "focus", "blur", "resizes", "selections", "contextMenus",
];

export function visitFeatures(v: VisitEvidence, s: AgentScore): Feats {
  const f: Feats = {};
  const reqs = v.requests ?? [];
  const fps = v.client?.fingerprints ?? [];
  const bs = latestPerPage(v.client?.behaviors ?? []);

  // ---- requests and timing
  put(f, "req_count", reqs.length);
  put(f, "req_html_pages", reqs.filter((r) => r.isHtmlPage).length);
  put(f, "req_assets", reqs.filter((r) => r.isAsset).length);
  put(f, "req_post", reqs.filter((r) => r.method === "POST").length);
  put(f, "req_4xx", reqs.filter((r) => r.status >= 400 && r.status < 500).length);
  put(f, "req_probing", reqs.filter((r) => r.probing).length);
  put(f, "req_tor", reqs.some((r) => r.tor));
  put(f, "req_ua_library", reqs.some((r) => r.uaLibrary));
  put(f, "req_consistency_flags", reqs.reduce((n, r) => n + (r.consistencyFlags?.length ?? 0), 0));
  put(f, "req_verified_identity", reqs.some((r) => r.verdict === "verified"));
  put(f, "req_spoofed_identity", reqs.some((r) => r.verdict === "spoofed"));
  const times = reqs.map((r) => Date.parse(r.at)).filter(Number.isFinite).sort((a, b) => a - b);
  if (times.length) {
    put(f, "visit_duration_s", (times.at(-1)! - times[0]!) / 1000);
    const gaps = times.slice(1).map((t, i) => (t - times[i]!) / 1000);
    put(f, "req_gap_median_s", median(gaps));
    put(f, "req_gap_min_s", gaps.length ? Math.min(...gaps) : undefined);
  }
  put(f, "shop_events", v.shopEvents?.length ?? 0);

  // ---- page-script coverage (did the tag report at all, and how much)
  const pages = new Set(reqs.filter((r) => r.isHtmlPage).map((r) => r.path)).size;
  put(f, "client_fp_beacons", fps.length);
  put(f, "client_behavior_pages", bs.length);
  if (pages) put(f, "client_behavior_page_share", bs.length / pages);
  put(f, "client_unbound_beacons", v.client?.unboundBeacons ?? 0);
  put(f, "client_probe_hits", (v.client?.probes ?? []).reduce((n: number, p: any) => n + (Array.isArray(p?.hits) ? p.hits.length : 0), 0));
  const artifacts = [...fps, ...bs].flatMap((d: any) => (Array.isArray(d.artifacts) ? d.artifacts : []));
  put(f, "dom_artifacts", artifacts.length);
  put(f, "dom_known_artifact", artifacts.some((a: any) => a?.known));
  put(f, "dom_foreign_nodes", bs.reduce((n: number, b: any) => n + (Number(b.foreign?.count) || 0), 0));

  // ---- behaviour (summed over pages)
  if (bs.length) {
    for (const k of BEHAVIOR_COUNTERS) put(f, `beh_${k}`, bs.reduce((n: number, b: any) => n + (Number(b.behavior?.[k]) || 0), 0));
    put(f, "beh_maxSpeed", Math.max(...bs.map((b: any) => Number(b.behavior?.maxSpeed) || 0)));
    for (const k of ["printable", "nav", "modifier", "enter", "other"]) put(f, `beh_key_${k}`, bs.reduce((n: number, b: any) => n + (Number(b.behavior?.keyKinds?.[k]) || 0), 0));
    const inputTypes: Record<string, number> = {};
    for (const b of bs as any[]) for (const [t, n] of Object.entries(b.behavior?.inputs ?? {})) inputTypes[t] = (inputTypes[t] ?? 0) + (Number(n) || 0);
    for (const [t, n] of Object.entries(inputTypes)) put(f, `beh_input_${slug(t)}`, n);
    const keyGaps = (bs as any[]).flatMap((b) => (Array.isArray(b.behavior?.keyIntervals) ? b.behavior.keyIntervals : [])).filter((x: unknown) => typeof x === "number");
    put(f, "beh_key_gap_median_ms", median(keyGaps));
    put(f, "beh_key_gap_std_ms", std(keyGaps));
    const clicks = (bs as any[]).flatMap((b) => (Array.isArray(b.behavior?.clicks) ? b.behavior.clicks : []));
    if (clicks.length) {
      put(f, "click_n", clicks.length);
      put(f, "click_trusted_share", clicks.filter((c: any) => c.trusted).length / clicks.length);
      put(f, "click_had_mousedown_share", clicks.filter((c: any) => c.hadMouseDown).length / clicks.length);
      put(f, "click_zero_coords", clicks.filter((c: any) => c.zeroCoords).length);
      const off = clicks.map((c: any) => Math.hypot(Number(c.dx) || 0, Number(c.dy) || 0));
      put(f, "click_centre_offset_median", median(off));
      put(f, "click_centred_share", off.filter((d) => d < 0.05).length / clicks.length);
      put(f, "click_ms_since_move_median", median(clicks.map((c: any) => Number(c.msSinceMove)).filter(Number.isFinite)));
      put(f, "click_moves_last1s_mean", mean(clicks.map((c: any) => Number(c.movesLast1s)).filter(Number.isFinite)));
    }
    const first = bs.map((b: any) => Number(b.behavior?.firstInteraction)).filter(Number.isFinite);
    put(f, "beh_first_interaction_median_ms", median(first));
    put(f, "beh_hidden_pages", bs.filter((b: any) => b.visibility === "hidden").length);
  }

  // ---- browser fingerprint (first page-load report)
  const fp: any = fps[0];
  if (fp) {
    const n = fp.nav ?? {};
    put(f, "fp_webdriver", n.webdriver);
    put(f, "fp_hw_concurrency", n.hardwareConcurrency);
    put(f, "fp_device_memory", n.deviceMemory);
    put(f, "fp_max_touch", n.maxTouchPoints);
    put(f, "fp_plugins", Array.isArray(n.plugins) ? n.plugins.length : undefined);
    put(f, "fp_languages", Array.isArray(n.languages) ? n.languages.length : undefined);
    put(f, "fp_pdf_viewer", n.pdfViewerEnabled);
    put(f, "fp_dnt", n.doNotTrack === "1" ? 1 : n.doNotTrack == null ? undefined : 0);
    put(f, "fp_rtt", n.connection?.rtt);
    put(f, "fp_downlink", n.connection?.downlink);
    put(f, "fp_platform_mac", typeof n.platform === "string" ? /mac/i.test(n.platform) : undefined);
    put(f, "fp_platform_win", typeof n.platform === "string" ? /win/i.test(n.platform) : undefined);
    put(f, "fp_platform_linux", typeof n.platform === "string" ? /linux/i.test(n.platform) : undefined);
    const sc = fp.screen ?? {};
    put(f, "fp_screen_w", sc.w); put(f, "fp_screen_h", sc.h); put(f, "fp_dpr", sc.dpr);
    put(f, "fp_inner_w", sc.innerW); put(f, "fp_inner_h", sc.innerH);
    if (num(sc.outerW) && num(sc.innerW)) put(f, "fp_chrome_w", sc.outerW - sc.innerW);
    if (num(sc.outerH) && num(sc.innerH)) put(f, "fp_chrome_h", sc.outerH - sc.innerH);
    put(f, "fp_tz_offset_min", fp.intl?.tzOffset);
    put(f, "fp_tz_utc", typeof fp.intl?.tz === "string" ? /^(UTC|Etc\/UTC|Etc\/GMT)$/.test(fp.intl.tz) : undefined);
    put(f, "fp_fonts", Array.isArray(fp.fonts) ? fp.fonts.length : num(fp.fonts?.count));
    put(f, "fp_voices", fp.voices);
    put(f, "fp_has_focus", fp.doc?.hasFocus);
    put(f, "fp_visible", typeof fp.doc?.visibility === "string" ? fp.doc.visibility === "visible" : undefined);
    put(f, "fp_referrer", typeof fp.doc?.referrer === "string" ? fp.doc.referrer.length > 0 : undefined);
    put(f, "fp_globals_diff", Array.isArray(fp.globalsDiff) ? fp.globalsDiff.length : undefined);
    if (fp.automation && typeof fp.automation === "object") put(f, "fp_automation_flags", Object.values(fp.automation).filter((x) => x === true).length);
    const r = fp.webgl?.renderer ?? fp.webgl?.unmaskedRenderer;
    if (typeof r === "string") put(f, "fp_webgl_software", /swiftshader|llvmpipe|software|mesa offscreen/i.test(r));
    put(f, "fp_media_pointer_fine", fp.media?.pointerFine);
    put(f, "fp_media_hover", fp.media?.hover);
  }

  // ---- network
  put(f, "net_known_asn", v.asn != null);
  put(f, "net_country_known", v.country != null);

  // ---- scorer's derived evidence (inputs to its rules, not its outputs)
  const checkVal: Record<string, number> = { match: 1, mismatch: -1, unknown: 0 };
  for (const c of s.checks ?? []) if (c?.id && c.status in checkVal) put(f, `chk_${slug(c.id)}`, checkVal[c.status]);
  for (const [k, x] of Object.entries(s.input ?? {})) put(f, `in_${slug(k)}`, x);
  put(f, "env_tells", s.environment?.tells?.length ?? 0);
  put(f, "env_utc_timezone", s.environment?.utcTimezone);
  const c: any = s.control ?? {};
  for (const k of ["jumpClicks", "scriptFilledFields", "scriptFilledPages", "autofilledFields", "inputlessScrollPages"]) put(f, `ctl_${slug(k)}`, c[k]);
  if (Array.isArray(c.pages)) {
    put(f, "ctl_pages", c.pages.length);
    put(f, "ctl_agent_pages", c.pages.filter((p: any) => p.driver === "agent").length);
    put(f, "ctl_human_pages", c.pages.filter((p: any) => p.driver === "human").length);
  }
  put(f, "ctl_handover", c.handover != null);
  // Each rule's weight as fired (0 = didn't fire is NOT recorded; absent = didn't fire).
  for (const r of s.reasons ?? []) if (r?.signal) f[`sig_${slug(r.signal)}`] = Math.round(((f[`sig_${slug(r.signal)}`] ?? 0) + (Number(r.weight) || 0)) * 1000) / 1000;
  return f;
}
