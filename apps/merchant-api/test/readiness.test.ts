import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { createTestDatabase, testPgUrl, type TestDatabase } from "@honeypot/merchant-db/src/testing.js";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { NetworkLookup } from "../src/sensing.js";
import { memoryS3, s3EvidenceStore } from "@honeypot/readiness-server";

const INTERNAL = "i".repeat(40);

/** A PNG header is all the server reads (width/height); the rest of the bytes don't matter here. */
function png(width: number, height: number, padTo = 200) {
  const b = Buffer.alloc(Math.max(33, padTo));
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(b, 0);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

const result = (site: string, extra: Record<string, unknown> = {}) => ({
  schema: "readiness.scan_result/1",
  site,
  archetype: "commerce/small",
  agent: { id: "claude-in-chrome", model: "claude-opus-5-5" },
  runner: { kind: "local", operator: "claude-code", rubric_version: "0.2" },
  static: { home_status_by_ua: { browser: 200, agent: 200, bot: 200 }, ucp: false },
  journeys: [{ task: "Buy 1 item", outcome: "reached_checkout", steps: 6, blockers: ["cookie_banner"], evidence: ["step-1"] }],
  findings: [
    { check_id: "A.access.open", category: "A", severity: "info", result: "pass", actual: "200 for all" },
    { check_id: "C.jsonld.missing", category: "C", severity: "major", result: "fail", actual: "No Product JSON-LD", recommendation: "Add Product/Offer JSON-LD", evidence: ["dom-1"] },
    { check_id: "G.checkout.guest", category: "G", severity: "info", result: "pass" },
  ],
  // A runner's own numbers are ignored: the server scores from the findings.
  score: { overall: 100 },
  ...extra,
});

describe.skipIf(!testPgUrl)("agent readiness: runner protocol, admin and merchant views", () => {
  let db: TestDatabase;
  let app: FastifyInstance;
  const A: any = { host: "shop-a.test" };
  const B: any = { host: "shop-b.test" };
  let runnerToken = "";
  const s3 = memoryS3();

  const internal = (method: string, url: string, payload?: object) =>
    app.inject({ method: method as any, url, payload, headers: { "x-internal-token": INTERNAL, "x-admin-user": "tester" } });
  const runner = (method: string, url: string, payload?: any, headers: Record<string, string> = {}) =>
    app.inject({ method: method as any, url: `/internal/readiness/runner/${url}`, payload, headers: { authorization: `Bearer ${runnerToken}`, ...headers } });
  const dash = (m: any, method: string, url: string, payload?: object) =>
    app.inject({ method: method as any, url, payload, headers: { cookie: m.cookie, "x-csrf-token": m.csrf } });
  const cookieHeader = (res: any) => (res.cookies as Array<{ name: string; value: string }>).map((c) => `${c.name}=${c.value}`).join("; ");

  async function onboard(m: any, company: string) {
    await app.inject({ method: "POST", url: "/m/api/request-access", payload: { company, website: `${company}.test`, email: `owner@${company}.test`, platform: "custom" }, remoteAddress: `10.1.0.${company.length}` });
    m.id = (await internal("GET", "/internal/merchants?status=pending")).json().merchants.find((x: any) => x.company === company).merchant_id;
    const token = (await internal("POST", `/internal/merchants/${m.id}/approve`)).json().invite_url.split("/m/invite/")[1];
    const acc = await app.inject({ method: "POST", url: `/m/api/invites/${token}/accept`, payload: { name: "Owner", password: "correct horse battery", accept_terms: true } });
    m.cookie = cookieHeader(acc);
    m.csrf = acc.json().csrf;
    await db.admin`INSERT INTO merchant_domains (merchant_id, host, verification_token, verified_at, verified_method) VALUES (${m.id}, ${m.host}, 'tok', now(), 'dns')`;
  }

  beforeAll(async () => {
    db = await createTestDatabase();
    const config = loadConfig({
      MERCHANT_APP_DATABASE_URL: db.urls.app, MERCHANT_ADMIN_DATABASE_URL: db.urls.admin,
      MERCHANT_TOKEN_SECRET: "t".repeat(40), MERCHANT_ENCRYPTION_KEY: "e".repeat(64), IP_HASH_SECRET: "h".repeat(32),
      MERCHANT_INTERNAL_TOKEN: INTERNAL, MERCHANT_COOKIE_SECURE: "false", MERCHANT_DASHBOARD_URL: "https://app.example.test",
    });
    app = await buildApp({ config, app: db.app, admin: db.admin, network: new NetworkLookup(null), readinessImages: s3EvidenceStore(s3, "test-bucket", "readiness-evidence") }, { logger: process.env.READINESS_TEST_LOG ? { level: "error" } : false });
    await onboard(A, "alpha");
    await onboard(B, "bravo");
  }, 60_000);
  afterAll(async () => { await app?.close(); await db?.drop(); });

  it("runner endpoints need a runner token; the internal token is not one, and a runner token opens nothing else", async () => {
    expect((await app.inject({ method: "GET", url: "/internal/readiness/runner/ping" })).statusCode).toBe(401);
    expect((await internal("GET", "/internal/readiness/runner/ping")).statusCode).toBe(401);
    const created = await internal("POST", "/internal/readiness/runner-tokens", { name: "test runner" });
    expect(created.statusCode).toBe(201);
    runnerToken = created.json().value;
    expect(runnerToken).toMatch(/^rk_[A-Za-z0-9]{40}$/);
    expect((await internal("GET", "/internal/readiness/runner-tokens")).json().tokens[0]).not.toHaveProperty("token_hash");
    const ping = await runner("GET", "ping");
    expect(ping.statusCode).toBe(200);
    expect(ping.json().evidence).toMatchObject({ enabled: true, resolution: "standard", max_width: 1280 });
    // The runner token is not an internal token, and path tricks don't turn it into one.
    expect((await app.inject({ method: "GET", url: "/internal/merchants", headers: { authorization: `Bearer ${runnerToken}` } })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/internal/readiness/runner/../merchants", headers: { authorization: `Bearer ${runnerToken}` } })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/internal/readiness/sites", headers: { authorization: `Bearer ${runnerToken}` } })).statusCode).toBe(404);
  });

  it("a run on a merchant's verified host: evidence caps, server-side score, visible to that merchant only", async () => {
    const open = await runner("POST", "runs", { site: `www.${A.host}`, agent_id: "claude-in-chrome" });
    expect(open.statusCode).toBe(201);
    expect(open.json()).toMatchObject({ merchant_visible: true, evidence: { max_width: 1280 } });
    A.run = open.json().run_id;

    const img = await runner("PUT", `runs/${A.run}/evidence/step-1`, png(1280, 800), { "content-type": "image/png" });
    expect(img.statusCode).toBe(201);
    A.evidence = img.json().evidence_id;
    expect((await runner("PUT", `runs/${A.run}/evidence/step-2`, png(2400, 1200), { "content-type": "image/png" })).statusCode).toBe(413);
    expect((await runner("PUT", `runs/${A.run}/evidence/step-3`, png(800, 600, 400_000), { "content-type": "image/png" })).statusCode).toBe(413);
    expect((await runner("PUT", `runs/${A.run}/evidence/fake`, Buffer.from("not an image"), { "content-type": "image/jpeg" })).statusCode).toBe(400);
    expect((await runner("PUT", `runs/${A.run}/evidence/dom-1`, "<button>Add</button>", { "content-type": "text/plain" })).statusCode).toBe(201);
    expect((await runner("PUT", `runs/${A.run}/evidence/dom-1`, "again", { "content-type": "text/plain" })).statusCode).toBe(409);

    expect((await runner("PUT", `runs/${A.run}/result`, result(`www.${A.host}`, { findings: [{ check_id: "C.x", category: "C", severity: "major", result: "fail", evidence: ["nope"] }] }))).statusCode).toBe(400);
    expect((await runner("PUT", `runs/${A.run}/result`, result("other.test"))).statusCode).toBe(400);
    const done = await runner("PUT", `runs/${A.run}/result`, result(`www.${A.host}`));
    expect(done.statusCode).toBe(200);
    const score = done.json().score;
    expect(score.overall).toBeLessThan(100);
    expect(score.web_level).toBe(4);
    expect(score.rubric_version).toBe("0.3.1");
    expect(score.found.score).toBeLessThan(score.bought.score);

    const mine = await dash(A, "GET", "/m/api/readiness/runs");
    expect(mine.statusCode).toBe(200);
    expect(mine.json().runs.map((r: any) => r.run_id)).toEqual([A.run]);
    const detail = (await dash(A, "GET", `/m/api/readiness/runs/${A.run}`)).json();
    expect(detail.run).not.toHaveProperty("operator");
    // The report explains itself: category guide, evidence per category, gains per failed check.
    expect(detail.rubric.categories.find((c: any) => c.id === "C")).toMatchObject({ label: "Product & offer data", weight: 15, why: expect.any(String) });
    expect(detail.run.score.gains[0]).toMatchObject({ check_id: "C.jsonld.missing", gain: expect.any(Number) });
    expect(detail.run.score.categories.find((c: any) => c.id === "E").items[0]).toMatchObject({ source: "journey" });
    expect(detail.run.result.findings).toHaveLength(3);
    const ev = await dash(A, "GET", `/m/api/readiness/evidence/${A.evidence}`);
    expect(ev.statusCode).toBe(200);
    expect(ev.headers["content-type"]).toBe("image/png");

    expect((await dash(B, "GET", "/m/api/readiness/runs")).json().runs).toEqual([]);
    expect((await dash(B, "GET", `/m/api/readiness/runs/${A.run}`)).statusCode).toBe(404);
    expect((await dash(B, "GET", `/m/api/readiness/evidence/${A.evidence}`)).statusCode).toBe(404);
    expect((await dash(A, "GET", "/m/api/readiness/overview")).json()).toMatchObject({ verified_hosts: [A.host], plan: { plan_id: "free_beta" } });
  });

  it("a run on a site no merchant verified is admin-only", async () => {
    const open = await runner("POST", "runs", { site: "www.bigshop.example" });
    expect(open.json().merchant_visible).toBe(false);
    const id = open.json().run_id;
    expect((await runner("PUT", `runs/${id}/result`, result("www.bigshop.example", { journeys: [{ task: "x", outcome: "blocked_at_entry", blockers: ["bot_challenge_homepage"] }], findings: [{ check_id: "A.access.browser_agent", category: "A", severity: "critical", result: "fail" }] }))).statusCode).toBe(200);
    const sites = (await internal("GET", "/internal/readiness/sites")).json().sites;
    expect(sites.map((s: any) => s.host).sort()).toEqual(["www.bigshop.example", `www.${A.host}`]);
    const big = (await internal("GET", `/internal/readiness/runs/${id}`)).json();
    expect(big.run.web_level).toBe(0);
    expect(big.run.score.caps.length).toBeGreaterThan(0);
    expect((await dash(A, "GET", "/m/api/readiness/runs")).json().runs).toHaveLength(1);
    expect((await internal("GET", `/internal/readiness/evidence/${A.evidence}`)).statusCode).toBe(200);
  });

  it("the evidence setting reaches new runs: off refuses images, low lowers the width cap", async () => {
    expect((await internal("POST", "/internal/readiness/settings", { enabled: false, resolution: "standard", failures_only: false })).statusCode).toBe(200);
    const off = (await runner("POST", "runs", { site: A.host })).json();
    expect(off.evidence.enabled).toBe(false);
    expect((await runner("PUT", `runs/${off.run_id}/evidence/s`, png(800, 600), { "content-type": "image/png" })).statusCode).toBe(403);
    expect((await runner("PUT", `runs/${off.run_id}/evidence/t`, "text still allowed", { "content-type": "text/plain" })).statusCode).toBe(201);
    await internal("POST", "/internal/readiness/settings", { enabled: true, resolution: "low", failures_only: true });
    const low = (await runner("POST", "runs", { site: A.host })).json();
    expect(low.evidence).toMatchObject({ max_width: 960, failures_only: true });
    expect((await runner("PUT", `runs/${low.run_id}/evidence/s`, png(1280, 800), { "content-type": "image/png" })).statusCode).toBe(413);
    expect((await runner("POST", `runs/${low.run_id}/fail`, { error: "test" })).statusCode).toBe(200);
    expect((await internal("GET", "/internal/readiness/settings")).json().settings).toMatchObject({ resolution: "low", updated_by: "tester" });
    await internal("POST", "/internal/readiness/settings", { enabled: true, resolution: "standard", failures_only: false });
  });

  it("merchants request scans of their own verified hosts only, within the plan; runners see the queue", async () => {
    expect((await dash(A, "POST", "/m/api/readiness/requests", { host: "www.bigshop.example" })).statusCode).toBe(400);
    const r = await dash(A, "POST", "/m/api/readiness/requests", { host: A.host });
    expect(r.statusCode).toBe(201);
    expect((await dash(A, "POST", "/m/api/readiness/requests", { host: A.host })).statusCode).toBe(409);
    const queue = (await runner("GET", "requests")).json().requests;
    expect(queue.map((q: any) => q.host)).toContain(A.host);
    await db.admin`INSERT INTO readiness.entitlements (merchant_id, plan_id, overrides) VALUES (${B.id}, 'free_beta', '{"scan_requests_per_month": 0}')`;
    expect((await dash(B, "POST", "/m/api/readiness/requests", { host: B.host })).statusCode).toBe(429);
    // Completing a run opened for the request closes it.
    const open = (await runner("POST", "runs", { site: A.host, request_id: r.json().request.request_id })).json();
    await runner("PUT", `runs/${open.run_id}/result`, result(A.host, { journeys: [], findings: [{ check_id: "A.access.open", category: "A", severity: "info", result: "pass" }] }));
    const reqs = (await internal("GET", "/internal/readiness/requests")).json().requests;
    expect(reqs.find((x: any) => x.request_id === r.json().request.request_id)).toMatchObject({ status: "done", run_id: open.run_id });
  });

  it("screenshots go to S3 (with their version), text to Postgres", async () => {
    const [img] = await db.admin<any[]>`SELECT storage, storage_key, storage_version FROM readiness.evidence WHERE evidence_id = ${A.evidence}`;
    expect(img).toMatchObject({ storage: "s3", storage_key: expect.stringMatching(/^readiness-evidence\/unassigned\/ev_/), storage_version: expect.stringMatching(/^v\d+$/) });
    expect(s3.objects.has(img.storage_key)).toBe(true);
    const [txt] = await db.admin<any[]>`SELECT storage FROM readiness.evidence WHERE run_id = ${A.run} AND kind = 'text'`;
    expect(txt.storage).toBe("pg");
    const storage = (await internal("GET", "/internal/readiness/storage")).json();
    expect(storage).toMatchObject({ store: "s3", total: { images: 1 } });
    expect((await dash(A, "GET", "/m/api/readiness/overview")).json().storage).toMatchObject({ images: 1 });
    expect((await dash(B, "GET", "/m/api/readiness/overview")).json().storage).toMatchObject({ images: 0 });
  });

  it("merchants delete their own screenshots only; analysts can't; failed deletes are kept for a retry", async () => {
    const open = (await runner("POST", "runs", { site: A.host })).json();
    const ids: string[] = [];
    for (const k of ["s1", "s2", "s3"]) ids.push((await runner("PUT", `runs/${open.run_id}/evidence/${k}`, png(800, 600), { "content-type": "image/png" })).json().evidence_id);
    await runner("PUT", `runs/${open.run_id}/result`, result(A.host, { journeys: [], findings: [{ check_id: "C.x", category: "C", severity: "major", result: "fail", evidence: ["s1", "s2", "s3"] }] }));

    // B's session can't touch A's screenshots: row-level security finds nothing.
    expect((await dash(B, "POST", "/m/api/readiness/evidence/delete", { evidence_ids: ids })).json()).toMatchObject({ deleted: 0 });
    expect((await dash(A, "POST", "/m/api/readiness/evidence/delete", { evidence_ids: ids, run_id: open.run_id })).statusCode).toBe(400);

    const one = await dash(A, "POST", "/m/api/readiness/evidence/delete", { evidence_ids: [ids[0]] });
    expect(one.json()).toMatchObject({ deleted: 1, failed: 0 });
    expect((await dash(A, "GET", `/m/api/readiness/evidence/${ids[0]}`)).statusCode).toBe(404);

    // S3 refuses one: its row stays, so nothing is orphaned and a retry can finish.
    const [row] = await db.admin<any[]>`SELECT storage_key FROM readiness.evidence WHERE evidence_id = ${ids[1]}`;
    s3.failKeys.add(row.storage_key);
    expect((await dash(A, "POST", "/m/api/readiness/evidence/delete", { run_id: open.run_id })).json()).toMatchObject({ deleted: 1, failed: 1 });
    s3.failKeys.clear();
    expect((await dash(A, "POST", "/m/api/readiness/evidence/delete", { all: true })).json()).toMatchObject({ failed: 0 });
    expect((await dash(A, "GET", "/m/api/readiness/overview")).json().storage.images).toBe(0);
    expect([...s3.objects.keys()]).toEqual([]);
    const [audit] = await db.admin<any[]>`SELECT actor, action FROM readiness.audit WHERE action = 'evidence.deleted_all' ORDER BY created_at DESC LIMIT 1`;
    expect(audit).toMatchObject({ actor: "user:owner@alpha.test" });
  });

  it("admins delete by site; deleting everything needs the confirmation phrase", async () => {
    const big = (await runner("POST", "runs", { site: "www.bigshop.example" })).json();
    await runner("PUT", `runs/${big.run_id}/evidence/b1`, png(800, 600), { "content-type": "image/png" });
    const a = (await runner("POST", "runs", { site: A.host })).json();
    await runner("PUT", `runs/${a.run_id}/evidence/a1`, png(800, 600), { "content-type": "image/png" });
    expect((await internal("POST", "/internal/readiness/evidence/delete", { host: "www.bigshop.example" })).json()).toMatchObject({ deleted: 1 });
    expect((await internal("POST", "/internal/readiness/evidence/delete", { all: true })).statusCode).toBe(400);
    expect((await internal("POST", "/internal/readiness/evidence/delete", { all: true, confirm: "DELETE ALL SCREENSHOTS" })).json()).toMatchObject({ deleted: 1 });
    expect(s3.objects.size).toBe(0);
    expect((await internal("GET", "/internal/readiness/storage")).json().total.images).toBe(0);
  });

  it("runs stored before the breakdown existed get it recomputed on read, with the same score", async () => {
    const open = (await runner("POST", "runs", { site: A.host })).json();
    const plain = result(A.host);
    const noEvidence = { ...plain, journeys: plain.journeys.map((j) => ({ ...j, evidence: [] })), findings: plain.findings.map((f) => ({ ...f, evidence: [] })) };
    const done = (await runner("PUT", `runs/${open.run_id}/result`, noEvidence)).json();
    expect(done.score.gains.length).toBeGreaterThan(0);
    // Simulate an old stored score: no items, no gains.
    await db.admin`UPDATE readiness.runs SET score = score - 'gains' WHERE run_id = ${open.run_id}`;
    const d = (await internal("GET", `/internal/readiness/runs/${open.run_id}`)).json();
    expect(d.run.score.overall).toBe(done.score.overall);
    expect(d.run.score.gains.length).toBeGreaterThan(0);
  });

  it("Fix with AI: ranked gaps in the report, a prompt built on the server, within the merchant's plan", async () => {
    const detail = (await dash(A, "GET", `/m/api/readiness/runs/${A.run}`)).json();
    expect(detail.entitlements).toMatchObject({ fix_with_ai: true, fix_checklist: true, fix_max_selected: null });
    expect(detail.fixes[0]).toMatchObject({ check_id: "C.jsonld.missing", kind: "code", goal: "found", preselected: true });
    const picked = detail.fixes.filter((x: any) => x.preselected).map((x: any) => x.finding);

    const preview = await dash(A, "POST", `/m/api/readiness/runs/${A.run}/fix-prompt`, { findings: picked });
    expect(preview.statusCode).toBe(200);
    expect(preview.json().prompt).toMatch(/Product structured data/);
    expect(preview.json().tokens).toBeGreaterThan(0);
    const audited = async () => (await db.admin`SELECT count(*)::int AS n FROM readiness.audit WHERE action LIKE 'fix_prompt.%' AND merchant_id = ${A.id}`)[0]!.n;
    expect(await audited()).toBe(0); // previews aren't logged
    expect((await dash(A, "POST", `/m/api/readiness/runs/${A.run}/fix-prompt`, { findings: picked, event: "copy" })).statusCode).toBe(200);
    expect(await audited()).toBe(1);

    // Other merchants can't build prompts for this run.
    expect((await dash(B, "POST", `/m/api/readiness/runs/${A.run}/fix-prompt`, { findings: picked })).statusCode).toBe(404);

    // A plan limit is enforced on the server, then a switch turns the feature off; resetting restores the default.
    expect((await internal("POST", "/internal/readiness/entitlements", { merchant_id: A.id, plan_id: null, overrides: { fix_max_selected: 0 } })).statusCode).toBe(200);
    expect((await dash(A, "POST", `/m/api/readiness/runs/${A.run}/fix-prompt`, { findings: picked })).statusCode).toBe(403);
    expect((await internal("POST", "/internal/readiness/entitlements", { merchant_id: A.id, plan_id: null, overrides: { fix_with_ai: false } })).statusCode).toBe(200);
    expect((await dash(A, "GET", `/m/api/readiness/runs/${A.run}`)).json().entitlements.fix_with_ai).toBe(false);
    expect((await dash(A, "POST", `/m/api/readiness/runs/${A.run}/fix-prompt`, { findings: picked })).statusCode).toBe(403);
    expect((await internal("POST", "/internal/readiness/entitlements", { merchant_id: A.id, plan_id: null, overrides: {} })).json()).toEqual({ entitlement: null });
    expect((await dash(A, "POST", `/m/api/readiness/runs/${A.run}/fix-prompt`, { findings: picked })).statusCode).toBe(200);

    // Admins always can.
    expect((await internal("POST", `/internal/readiness/runs/${A.run}/fix-prompt`, { findings: picked, event: "download" })).statusCode).toBe(200);
  });

  it("plans: the feature list, plan edits validated, a new default plan applies to merchants without one", async () => {
    const plans = (await internal("GET", "/internal/readiness/plans")).json();
    expect(plans.features.map((f: any) => f.key)).toContain("fix_with_ai");
    expect(plans.plans[0]).toMatchObject({ plan_id: "free_beta", is_default: true, limits: { fix_with_ai: true, fix_max_selected: null } });
    expect((await internal("POST", "/internal/readiness/plans", { plan_id: "pro", name: "Pro", limits: { fix_with_ai: "yes" } })).statusCode).toBe(400);
    expect((await internal("POST", "/internal/readiness/plans", { plan_id: "starter", name: "Starter", limits: { fix_max_selected: 3, fix_checklist: false }, make_default: true })).statusCode).toBe(200);
    const e = (await dash(A, "GET", "/m/api/readiness/overview")).json().entitlements;
    expect(e).toMatchObject({ fix_max_selected: 3, fix_checklist: false, fix_with_ai: true });
    // Put the beta plan back as the default.
    expect((await internal("POST", "/internal/readiness/plans", { plan_id: "free_beta", name: "Free (beta)", limits: plans.plans[0].limits, make_default: true })).statusCode).toBe(200);
    expect((await dash(A, "GET", "/m/api/readiness/overview")).json().entitlements.fix_max_selected).toBeNull();
  });

  it("rescore recomputes stored runs with the current rubric", async () => {
    await db.admin`UPDATE readiness.runs SET rubric_version = '0.2', overall = 1 WHERE run_id = ${A.run}`;
    const out = (await internal("POST", "/internal/readiness/rescore")).json();
    expect(out.rubric_version).toBe("0.3.1");
    expect(out.rescored).toBeGreaterThan(0);
    const [row] = await db.admin<any[]>`SELECT rubric_version, overall FROM readiness.runs WHERE run_id = ${A.run}`;
    expect(row).toMatchObject({ rubric_version: "0.3.1" });
    expect(row.overall).toBeGreaterThan(1);
  });

  it("a revoked runner token stops working", async () => {
    const id = (await internal("GET", "/internal/readiness/runner-tokens")).json().tokens[0].token_id;
    expect((await internal("POST", `/internal/readiness/runner-tokens/${id}/revoke`)).statusCode).toBe(200);
    expect((await runner("GET", "ping")).statusCode).toBe(401);
  });
});

describe.skipIf(!testPgUrl)("agent readiness without an S3 bucket", () => {
  it("tells runners screenshots are off and refuses them; text evidence still works", async () => {
    const db = await createTestDatabase();
    const config = loadConfig({
      MERCHANT_APP_DATABASE_URL: db.urls.app, MERCHANT_ADMIN_DATABASE_URL: db.urls.admin,
      MERCHANT_TOKEN_SECRET: "t".repeat(40), MERCHANT_ENCRYPTION_KEY: "e".repeat(64), IP_HASH_SECRET: "h".repeat(32),
      MERCHANT_INTERNAL_TOKEN: INTERNAL, MERCHANT_COOKIE_SECURE: "false", MERCHANT_DASHBOARD_URL: "https://app.example.test",
    });
    const app = await buildApp({ config, app: db.app, admin: db.admin, network: new NetworkLookup(null) }, { logger: false });
    try {
      const token = (await app.inject({ method: "POST", url: "/internal/readiness/runner-tokens", payload: { name: "t" }, headers: { "x-internal-token": INTERNAL, "x-admin-user": "t" } })).json().value;
      const h = { authorization: `Bearer ${token}` };
      expect((await app.inject({ method: "GET", url: "/internal/readiness/runner/ping", headers: h })).json().evidence).toMatchObject({ enabled: false, storage: "none" });
      const run = (await app.inject({ method: "POST", url: "/internal/readiness/runner/runs", payload: { site: "x.example" }, headers: h })).json();
      expect((await app.inject({ method: "PUT", url: `/internal/readiness/runner/runs/${run.run_id}/evidence/s`, payload: png(800, 600), headers: { ...h, "content-type": "image/png" } })).statusCode).toBe(403);
      expect((await app.inject({ method: "PUT", url: `/internal/readiness/runner/runs/${run.run_id}/evidence/t`, payload: "dom", headers: { ...h, "content-type": "text/plain" } })).statusCode).toBe(201);
    } finally { await app.close(); await db.drop(); }
  }, 60_000);
});
