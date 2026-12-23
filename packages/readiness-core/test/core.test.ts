import { describe, expect, it } from "vitest";
import { DEFAULT_EVIDENCE, imageSize, parseScanResult, runnerEvidencePolicy, scoreScan } from "../src/index.js";

const base = (extra: Record<string, unknown> = {}) => parseScanResult({
  schema: "readiness.scan_result/1",
  site: "Shop.Example.com",
  agent: { id: "claude-in-chrome" },
  runner: { kind: "local", operator: "claude-code", rubric_version: "0.2" },
  findings: [],
  ...extra,
});

const f = (check_id: string, severity: string, result: string, extra: Record<string, unknown> = {}) => ({
  check_id, category: check_id[0], severity, result, ...extra,
});

describe("ScanResult schema", () => {
  it("normalises the host and fills defaults", () => {
    const r = base();
    expect(r.success).toBe(true);
    expect(r.data).toMatchObject({ site: "shop.example.com", archetype: "commerce", depth: "standard", findings: [], journeys: [], beta: false });
    const { findings, ...noFindings } = r.data!;
    expect(parseScanResult(noFindings).success).toBe(false);
  });
  it("rejects a wrong schema, a bad host, bad check ids and bad evidence keys", () => {
    expect(base({ schema: "readiness.scan_result/2" }).success).toBe(false);
    expect(parseScanResult({ ...base().data, site: "http://x" }).success).toBe(false);
    expect(base({ findings: [f("A.Bad Id", "info", "pass")] }).success).toBe(false);
    expect(base({ findings: [f("A.ok", "info", "pass", { evidence: ["../etc"] })] }).success).toBe(false);
    expect(base({ journeys: [{ task: "x", outcome: "teleported" }] }).success).toBe(false);
  });
});

describe("scoreScan", () => {
  it("scores categories from findings and the best journey, ignoring untested ones", () => {
    const s = scoreScan(base({
      journeys: [{ task: "buy", outcome: "completed_purchase" }],
      findings: [f("C.jsonld.ok", "major", "pass"), f("C.price.mismatch", "major", "fail"), f("D.render", "minor", "not_tested")],
    }).data!);
    expect(s.web_level).toBe(5);
    expect(s.categories.find((c) => c.id === "C")!.score).toBe(50);
    expect(s.categories.find((c) => c.id === "G")!.score).toBe(100);
    expect(s.categories.find((c) => c.id === "D")!.score).toBeNull();
    expect(s.overall).toBeGreaterThan(50);
    expect(s.caps).toEqual([]);
  });
  it("caps: a critical failure caps its category, critical access caps overall at 60, a closed web door at 30", () => {
    const access = scoreScan(base({
      journeys: [{ task: "buy", outcome: "completed_purchase" }],
      findings: [f("A.access.bot", "critical", "fail"), f("C.ok", "major", "pass"), f("E.ok", "major", "pass"), f("G.ok", "major", "pass")],
    }).data!);
    expect(access.categories.find((c) => c.id === "A")!.score).toBeLessThanOrEqual(40);
    expect(access.overall).toBeLessThanOrEqual(60);
    expect(access.caps).toHaveLength(2);
    const closed = scoreScan(base({ journeys: [{ task: "buy", outcome: "blocked_at_entry", blockers: ["bot_challenge_homepage"] }], findings: [f("C.ok", "major", "pass")] }).data!);
    expect(closed.web_level).toBe(0);
    expect(closed.overall).toBeLessThanOrEqual(30);
    expect(closed.blockers).toEqual(["bot_challenge_homepage"]);
  });
  it("protocol level comes from verified protocol fields, else the static declaration", () => {
    expect(scoreScan(base({ static: { ucp: true } }).data!).protocol_level).toBe("declared");
    expect(scoreScan(base({ static: { ucp: true }, protocol: { ucp: "validated" } }).data!).protocol_level).toBe("validated");
    expect(scoreScan(base().data!).protocol_level).toBe("none");
  });
  it("never trusts numbers in the submission", () => {
    const r = base({ findings: [f("C.x", "major", "fail")], score: { overall: 100 } } as any);
    expect(scoreScan(r.data!).overall).toBe(0);
  });
});

describe("score breakdown", () => {
  const scan = base({
    journeys: [{ task: "buy", outcome: "reached_checkout" }],
    findings: [
      f("C.price.currency", "critical", "fail"),
      f("D.cta.duplicate", "minor", "partial"),
      f("A.open", "info", "pass"),
    ],
  }).data!;
  const s = scoreScan(scan);
  it("lists the evidence behind each category, journey included", () => {
    const d = s.categories.find((c) => c.id === "D")!;
    expect(d.score).toBe(50);
    expect(d.items).toEqual([{ source: "finding", ref: 1, label: "D.cta.duplicate", result: "partial", weight: 1.6, value: 0.5 }]);
    const e = s.categories.find((c) => c.id === "E")!;
    expect(e.findings).toBe(0);
    expect(e.items).toMatchObject([{ source: "journey", ref: "reached_checkout", result: "pass" }]);
  });
  it("ranks fixes by the overall points they add, from a real rescore", () => {
    expect(s.gains.map((g) => g.check_id)).toEqual(["C.price.currency", "D.cta.duplicate"]);
    const fixed = scoreScan({ ...scan, findings: scan.findings.map((x, i) => (i === 0 ? { ...x, result: "pass" as const } : x)) });
    expect(s.gains[0]!.gain).toBe(fixed.overall! - s.overall!);
    expect(s.categories.find((c) => c.id === "C")!.points_available).toBeGreaterThan(0);
    expect(s.categories.find((c) => c.id === "A")!.points_available).toBe(0);
  });
  it("reports the uncapped score when a cap applies", () => {
    const capped = scoreScan(base({ findings: [f("C.a", "critical", "fail"), f("C.b", "info", "pass", { weight: 5 }), f("C.c", "info", "pass", { weight: 5 }), f("C.d", "info", "pass", { weight: 5 })] }).data!);
    const c = capped.categories.find((x) => x.id === "C")!;
    expect(c.score).toBe(40);
    expect(c.uncapped).toBeGreaterThan(40);
  });
});

describe("evidence", () => {
  const png = (w: number, h: number) => {
    const b = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(b);
    b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
    return b;
  };
  const jpeg = (w: number, h: number) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03]);
  const webp8x = (w: number, h: number) => {
    const b = Buffer.alloc(30);
    b.write("RIFF", 0); b.write("WEBP", 8); b.write("VP8X", 12);
    b.writeUIntLE(w - 1, 24, 3); b.writeUIntLE(h - 1, 27, 3);
    return b;
  };
  it("reads image dimensions from headers", () => {
    expect(imageSize(png(1280, 800))).toEqual({ type: "image/png", width: 1280, height: 800 });
    expect(imageSize(jpeg(960, 540))).toEqual({ type: "image/jpeg", width: 960, height: 540 });
    expect(imageSize(webp8x(1600, 900))).toEqual({ type: "image/webp", width: 1600, height: 900 });
    expect(imageSize(Buffer.from("hello world, not an image"))).toBeNull();
  });
  it("turns the admin setting into a runner policy with hard caps", () => {
    expect(runnerEvidencePolicy(DEFAULT_EVIDENCE)).toMatchObject({ enabled: true, resolution: "standard", max_width: 1280, quality: 60, max_images: 80 });
    expect(runnerEvidencePolicy({ enabled: true, resolution: "low", failures_only: true })).toMatchObject({ max_width: 960, quality: 50, failures_only: true });
    expect(runnerEvidencePolicy({ enabled: false, resolution: "high", failures_only: false })).toMatchObject({ enabled: false, max_width: 1600 });
  });
});
