import { describe, it, expect } from "vitest";
import { scoreVisit, type RequestEvidence, type VisitEvidence } from "../src/agentScore.js";
import { FEATURE_VERSION, visitFeatures } from "../src/features.js";

const req = (over: Partial<RequestEvidence> = {}): RequestEvidence => ({
  at: "2026-11-29T10:00:00Z", method: "GET", path: "/", status: 200, verdict: "browser", agent: null, verdictMethod: null,
  verdictReasons: [], uaLibrary: null, aiApp: null, browserFamily: "chrome", consistencyFlags: [], tor: false,
  isHtmlPage: true, isAsset: false, probing: false, ...over,
});
const fp = { nav: { webdriver: false, hardwareConcurrency: 10, platform: "MacIntel", plugins: ["a", "b"], languages: ["en-US", "en"], connection: { rtt: 50, downlink: 10 } },
  screen: { w: 1512, h: 982, dpr: 2, innerW: 1512, innerH: 796, outerW: 1512, outerH: 900 }, intl: { tz: "Europe/Amsterdam", tzOffset: -60 }, doc: { visibility: "visible", hasFocus: true } };
const page = (pl: string, clicks: Array<Record<string, unknown>>, keyIntervals: number[] = []) => ({
  pl, clientT: 5000, visibility: "visible", foreign: { count: 3 },
  behavior: { mouseMoves: 40, clickCount: clicks.length, keyDowns: keyIntervals.length + 1, keyIntervals, keyKinds: { printable: 5 }, inputs: { insertText: 5 }, clicks },
});
const visit = (over: Partial<VisitEvidence> = {}): VisitEvidence => ({
  requests: [req(), req({ at: "2026-11-29T10:00:05Z", path: "/cart" }), req({ at: "2026-11-29T10:00:06Z", path: "/x.css", isHtmlPage: false, isAsset: true })],
  client: { fingerprints: [fp], behaviors: [page("pv_1", [{ trusted: true, dx: 0, dy: 0, hadMouseDown: true, msSinceMove: 20 }]), page("pv_2", [{ trusted: true, dx: 0.3, dy: 0.1, hadMouseDown: true, msSinceMove: 400 }], [120, 180, 90])] },
  asn: "AS1136", organization: "KPN B.V.", shopEvents: ["SHOP_CART"], ...over,
});

describe("visit features", () => {
  it("builds a flat numeric vector from the evidence and the scorer's signals", () => {
    const v = visit();
    const f = visitFeatures(v, scoreVisit(v));
    expect(FEATURE_VERSION).toBe("f1");
    expect(Object.values(f).every((x) => typeof x === "number" && Number.isFinite(x))).toBe(true);
    expect(f).toMatchObject({
      req_count: 3, req_html_pages: 2, req_assets: 1, visit_duration_s: 6, shop_events: 1,
      client_fp_beacons: 1, client_behavior_pages: 2, client_behavior_page_share: 1, dom_foreign_nodes: 6,
      beh_mouseMoves: 80, beh_clickCount: 2, click_n: 2, click_trusted_share: 1, click_centred_share: 0.5,
      beh_key_gap_median_ms: 120, beh_input_inserttext: 10, fp_hw_concurrency: 10, fp_platform_mac: 1, fp_chrome_h: 104, fp_tz_utc: 0,
    });
  });

  it("never includes the scorer's outputs or labels, and leaves missing data absent (not 0)", () => {
    const v = visit({ client: { fingerprints: [], behaviors: [] } });
    const f = visitFeatures(v, scoreVisit(v));
    for (const k of ["probability", "bucket", "agent", "proven", "lab_label", "type"]) expect(Object.keys(f).some((x) => x === k || x.endsWith(`_${k}`))).toBe(false);
    expect(f.client_behavior_pages).toBe(0);
    expect(f).not.toHaveProperty("beh_mouseMoves");
    expect(f).not.toHaveProperty("fp_hw_concurrency");
    expect(f).not.toHaveProperty("click_n");
  });

  it("records a known agent marker", () => {
    const v = visit({ client: { fingerprints: [{ ...fp, artifacts: [{ known: "perplexity-comet", attr: "data-perplexity-controlled-tab-indicator", tag: "DIV" }] }], behaviors: [] } });
    const f = visitFeatures(v, scoreVisit(v));
    expect(f.dom_known_artifact).toBe(1);
    expect(f.sig_agent_dom_marker).toBeGreaterThan(0);
  });
});
