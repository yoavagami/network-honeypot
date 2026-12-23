import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { failureEvidenceKeys, pushResult } from "../src/push.js";
import { convert, outcomeOf } from "../src/convertFieldTests.js";
import { parseScanResult } from "@honeypot/readiness-core";

const png = (w: number, h: number) => {
  const b = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(b);
  b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
};

const scan = {
  schema: "readiness.scan_result/1", site: "shop.example.com", agent: { id: "claude-in-chrome" },
  runner: { kind: "local", operator: "claude-code" },
  journeys: [{ task: "buy", outcome: "reached_checkout", evidence: ["j1"] }],
  findings: [
    { check_id: "C.bad", category: "C", severity: "major", result: "fail", evidence: ["f1", "dom"] },
    { check_id: "A.ok", category: "A", severity: "info", result: "pass", evidence: ["ok1"] },
  ],
};

function fakeServer(policy: Record<string, unknown>) {
  const calls: Array<{ method: string; path: string; body: any; type: string | null }> = [];
  const f = (async (url: string, init: any) => {
    const p = new URL(url).pathname.replace("/internal/readiness/runner/", "");
    calls.push({ method: init.method, path: p, body: init.body, type: init.headers["content-type"] ?? null });
    const ok = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
    if (p === "runs") return ok({ run_id: "rr_" + "a".repeat(20), merchant_visible: true, evidence: policy }, 201);
    if (p.includes("/evidence/")) return ok({}, 201);
    if (p.endsWith("/result")) return ok({ run_id: "x", merchant_visible: true, score: { overall: 50, web_level: 4, protocol_level: "none" } });
    if (p.endsWith("/fail")) return ok({});
    return ok({ error: { message: "nope" } }, 404);
  }) as unknown as typeof fetch;
  return { calls, fetch: f };
}

const policy = { enabled: true, resolution: "standard", max_width: 1280, quality: 60, failures_only: false, max_bytes: 350_000, max_images: 80 };

describe("runner push", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rr-"));
  writeFileSync(path.join(dir, "f1.png"), png(1000, 600));
  writeFileSync(path.join(dir, "j1.png"), png(1000, 600));
  writeFileSync(path.join(dir, "ok1.png"), png(1000, 600));
  writeFileSync(path.join(dir, "dom.txt"), "<button>Add</button>");

  it("opens a run, uploads referenced evidence, submits the result", async () => {
    const s = fakeServer(policy);
    await pushResult({ baseUrl: "http://t", token: "rk_x", fetch: s.fetch }, scan, { evidenceDir: dir });
    const seq = s.calls.map((c) => `${c.method} ${c.path.replace(/runs\/rr_a+/, "RUN")}`);
    expect(seq[0]).toBe("POST runs");
    expect(seq.at(-1)).toBe("PUT RUN/result");
    expect(seq.slice(1, -1).sort()).toEqual(["PUT RUN/evidence/dom", "PUT RUN/evidence/f1", "PUT RUN/evidence/j1", "PUT RUN/evidence/ok1"]);
    expect(s.calls.find((c) => c.path.endsWith("/dom"))!.type).toBe("text/plain");
  });

  it("failures only: skips evidence of passed checks and drops the dangling references", async () => {
    const s = fakeServer({ ...policy, failures_only: true });
    await pushResult({ baseUrl: "http://t", token: "rk_x", fetch: s.fetch }, scan, { evidenceDir: dir });
    expect(s.calls.some((c) => c.path.endsWith("/ok1"))).toBe(false);
    expect(s.calls.some((c) => c.path.endsWith("/j1"))).toBe(false);
    const result = JSON.parse(s.calls.at(-1)!.body);
    expect(result.findings[1].evidence).toEqual([]);
    expect(result.findings[0].evidence).toEqual(["f1", "dom"]);
  });

  it("evidence off: uploads text only", async () => {
    const s = fakeServer({ ...policy, enabled: false });
    await pushResult({ baseUrl: "http://t", token: "rk_x", fetch: s.fetch }, scan, { evidenceDir: dir });
    expect(s.calls.filter((c) => c.path.includes("/evidence/")).map((c) => c.path.split("/").pop())).toEqual(["dom"]);
  });

  it("failure keys cover failed findings and unfinished journeys", () => {
    const r = parseScanResult({ ...scan, journeys: [{ task: "b", outcome: "blocked_at_search", evidence: ["j2"] }] }).data!;
    expect([...failureEvidenceKeys(r)].sort()).toEqual(["dom", "f1", "j2"]);
  });
});

describe("field-test conversion", () => {
  it("maps 2026-12-23 outcomes and marks runs beta", () => {
    expect(outcomeOf("completed_purchase (prior run, verified in Stripe)")).toBe("completed_purchase");
    expect(() => outcomeOf("flew_away")).toThrow();
    const r = convert({ site: "www.ikea.com", task: "Buy a lamp", journey: { outcome: "reached_checkout", steps: 9, blockers: ["Cookie banner twice"] }, findings: [], static: { ucp: true } });
    expect(r).toMatchObject({ site: "www.ikea.com", beta: true, protocol: { ucp: "declared" }, journeys: [{ outcome: "reached_checkout", blockers: ["cookie_banner_twice"] }] });
  });
});
