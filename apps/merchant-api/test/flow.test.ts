import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import type { FastifyInstance } from "fastify";
import { createTestDatabase, testPgUrl, type TestDatabase } from "@honeypot/merchant-db/src/testing.js";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { NetworkLookup } from "../src/sensing.js";
import { runRetention, runScoringTick } from "../src/scoring/worker.js";
import { dispatchDue } from "../src/webhooks/dispatcher.js";
import { verifySignature } from "../src/webhooks/sign.js";
import { signLabToken } from "@honeypot/detection";
import { parseIgnoreList, raiseAlert } from "../src/siteAlerts.js";
import { backfillFeatures } from "../src/scoring/backfillFeatures.js";
import { configureMl, MlRuntime } from "../src/ml/runtime.js";
import { runMlTick } from "../src/ml/worker.js";
import { backfillPayFeatures } from "../src/ml/backfillPay.js";
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const spec = JSON.parse(readFileSync(fileURLToPath(new URL("../../../packages/merchant-contract/openapi.json", import.meta.url)), "utf8"));
const ajv = new (Ajv2020 as any)({ strict: false, allErrors: true });
(addFormats as any)(ajv);
ajv.addSchema({ $id: "oa", components: spec.components });
const matches = (schema: string, value: unknown) => {
  const v = ajv.getSchema(`oa#/components/schemas/${schema}`)!;
  const ok = v(value);
  if (!ok) throw new Error(`${schema}: ${JSON.stringify(v.errors)}`);
  return true;
};

const INTERNAL = "i".repeat(40);
const LAB_SECRET = "l".repeat(40);
const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

describe.skipIf(!testPgUrl)("merchant flow end to end", () => {
  let db: TestDatabase;
  let app: FastifyInstance;
  const A: any = {};
  const B: any = {};

  const cookieHeader = (res: any) => (res.cookies as Array<{ name: string; value: string }>).map((c) => `${c.name}=${c.value}`).join("; ");
  const internal = (method: "GET" | "POST", url: string, payload?: object) => app.inject({ method, url, payload, headers: { "x-internal-token": INTERNAL, "x-admin-user": "tester" } });
  const dash = (m: any, method: string, url: string, payload?: object) => app.inject({ method: method as any, url, payload, headers: { cookie: m.cookie, "x-csrf-token": m.csrf } });
  const collect = (m: any, body: object, origin = "http://localhost:3000") =>
    app.inject({ method: "POST", url: "/v1/collect", payload: JSON.stringify({ site_key: m.pk, ...body }), headers: { "content-type": "text/plain", origin, "user-agent": CHROME, "accept-language": "en-GB" } });
  const server = (m: any, method: "GET" | "POST", url: string, payload?: object, headers: Record<string, string> = {}) =>
    app.inject({ method, url, payload, headers: { authorization: `Bearer ${m.sk}`, ...headers } });

  async function onboard(m: any, company: string, email: string) {
    const r = await app.inject({ method: "POST", url: "/m/api/request-access", payload: { company, website: `${company}.test`, email, platform: "custom" }, remoteAddress: `10.0.0.${company.length}` });
    expect(r.statusCode).toBe(202);
    const list = (await internal("GET", "/internal/merchants?status=pending")).json().merchants;
    m.id = list.find((x: any) => x.company === company).merchant_id;
    const ap = await internal("POST", `/internal/merchants/${m.id}/approve`);
    expect(ap.statusCode).toBe(200);
    const token = ap.json().invite_url.split("/m/invite/")[1];
    expect((await app.inject({ method: "GET", url: `/m/api/invites/${token}` })).json()).toMatchObject({ company, role: "owner", email });
    const acc = await app.inject({ method: "POST", url: `/m/api/invites/${token}/accept`, payload: { name: "Owner", password: "correct horse battery", accept_terms: true } });
    expect(acc.statusCode).toBe(200);
    m.cookie = cookieHeader(acc);
    m.csrf = acc.json().csrf;
    expect((await app.inject({ method: "POST", url: `/m/api/invites/${token}/accept`, payload: { name: "Again", password: "correct horse battery", accept_terms: true } })).statusCode).toBe(404);
    const sk = await dash(m, "POST", "/m/api/keys", { kind: "secret", mode: "test" });
    expect(sk.statusCode).toBe(201);
    m.sk = sk.json().value;
    m.pk = (await dash(m, "GET", "/m/api/keys")).json().keys.find((k: any) => k.kind === "public" && !k.livemode).public_value;
  }

  beforeAll(async () => {
    db = await createTestDatabase();
    const config = loadConfig({
      MERCHANT_APP_DATABASE_URL: db.urls.app, MERCHANT_ADMIN_DATABASE_URL: db.urls.admin,
      MERCHANT_TOKEN_SECRET: "t".repeat(40), MERCHANT_ENCRYPTION_KEY: "e".repeat(64), IP_HASH_SECRET: "h".repeat(32),
      MERCHANT_INTERNAL_TOKEN: INTERNAL, MERCHANT_COOKIE_SECURE: "false", MERCHANT_DASHBOARD_URL: "https://app.example.test", LAB_LINK_SECRET: LAB_SECRET,
    });
    app = await buildApp({ config, app: db.app, admin: db.admin, network: new NetworkLookup(null) });
    await onboard(A, "alpha", "owner@alpha.test");
    await onboard(B, "bravo", "owner@bravo.test");
  }, 60_000);
  afterAll(async () => { await app?.close(); await db?.drop(); });

  it("collect: localhost works with test keys, other origins and secret keys are refused", async () => {
    const page = await collect(A, { kind: "page", pl: "pv_aaaaaaaaaaaa", path: "/products/1?email=x@y.z", t: 5, data: {} });
    expect(page.statusCode).toBe(200);
    expect(matches("CollectResponse", page.json())).toBe(true);
    expect(page.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    A.token = page.json().session_token;
    const evil = await collect(A, { kind: "page", pl: "pv_aaaaaaaaaaaa", path: "/" }, "https://evil.test");
    expect(evil.statusCode).toBe(403);
    expect(evil.json().error.code).toBe("origin_not_allowed");
    const wrong = await app.inject({ method: "POST", url: "/v1/collect", payload: JSON.stringify({ site_key: A.sk, kind: "page" }), headers: { "content-type": "text/plain", origin: "http://localhost:3000" } });
    expect(wrong.statusCode).toBe(400);
    const badEvent = await collect(A, { kind: "event", data: { name: "keylogger" } });
    expect(badEvent.statusCode).toBe(400);
  });

  it("collect keeps one session across a visit and stores the path without its query", async () => {
    const t = A.token;
    for (const [i, path] of ["/products/1", "/cart", "/checkout"].entries()) {
      const r = await collect(A, { kind: "page", session_token: t, pl: `pv_page${i}xxxxxx`, path, t: 10 });
      expect(r.statusCode).toBe(200);
    }
    await collect(A, { kind: "behavior", session_token: t, pl: "pv_page2xxxxxx", path: "/checkout", t: 900, data: { clicks: [] } });
    await collect(A, { kind: "event", session_token: t, pl: "pv_page2xxxxxx", path: "/checkout", data: { name: "pay_clicked", order_id: "ord_1" } });
    const sessions = await db.admin`SELECT DISTINCT session_id FROM merchant_events WHERE merchant_id = ${A.id}`;
    expect(sessions.length).toBe(1);
    const paths = await db.admin`SELECT path FROM merchant_events WHERE merchant_id = ${A.id} AND kind = 'page' ORDER BY created_at`;
    expect(paths[0]!.path).toBe("/products/1");
  });

  it("assess returns a contract-valid verdict, is idempotent, and refuses a reused key with another body", async () => {
    const body = { session_token: A.token, order: { id: "ord_1", amount: 12900, currency: "EUR" }, request: { ip: "203.0.113.7", user_agent: CHROME, headers: { accept: "*/*", "accept-language": "en-GB", "sec-fetch-site": "same-origin", cookie: "secret=1" } } };
    const r = await server(A, "POST", "/v1/assess", body);
    expect(r.statusCode).toBe(200);
    const a = r.json();
    expect(matches("Assessment", a)).toBe(true);
    expect(a).toMatchObject({ merchant_id: A.id, livemode: false, final: false, order: body.order });
    A.assessment = a.assessment_id;
    const again = await server(A, "POST", "/v1/assess", body);
    expect(again.json()).toEqual(a);
    const conflict = await server(A, "POST", "/v1/assess", { ...body, order: { ...body.order, amount: 1 } });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe("idempotency_conflict");
    const [row] = await db.admin`SELECT token_status, header_count, data FROM assessments a JOIN merchant_events e ON e.kind = 'assess' AND e.merchant_id = a.merchant_id WHERE a.assessment_id = ${a.assessment_id}`;
    expect(row!.token_status).toBe("valid");
    expect(row!.header_count).toBe(3);
  });

  it("assess without a token rests on server signals and says so", async () => {
    const r = await server(A, "POST", "/v1/assess", { order: { id: "ord_2", amount: 4900, currency: "USD" }, request: { ip: "198.51.100.9", user_agent: "python-httpx/0.27.0", headers: {} } });
    expect(r.statusCode).toBe(200);
    const a = r.json();
    expect(matches("Assessment", a)).toBe(true);
    expect(a.signals_used.client).toBe(false);
    expect(a.reasons[0].code).toBe("no_client_signals");
    // An HTTP library with no AI evidence: automated, but the scorer caps it below "agent".
    expect(a.score).toBeGreaterThan(0.35);
    expect(a.automation_type).not.toBe("human");
    const bad = await server(A, "POST", "/v1/assess", { session_token: "st_" + "x".repeat(20) + "." + "y".repeat(20), order: { id: "ord_3", amount: 1, currency: "USD" }, request: { ip: "198.51.100.9", user_agent: CHROME, headers: {} } });
    expect(bad.json().reasons.map((x: any) => x.code)).toContain("session_token_invalid");
  });

  it("assess takes cart detail and an intent reference, returns a decision and keeps its history", async () => {
    const order = {
      id: "ord_cart", amount: 13900, currency: "EUR",
      items: [{ sku: "dark-70", title: "Dark 70%", category: "chocolate", quantity: 3, unit_amount: 4300 }],
      shipping: { country: "NL", address_hash: "9c1185a5c5e9fc54612808977ee8f548", new_address: true },
      payment: { method: "card" },
    };
    const r = await server(A, "POST", "/v1/assess", { session_token: A.token, order, intent_ref: "in_demo.1", request: { ip: "203.0.113.7", user_agent: CHROME, headers: {} } });
    expect(r.statusCode).toBe(200);
    const a = r.json();
    expect(matches("Assessment", a)).toBe(true);
    // The cart detail stays out of the response.
    expect(a.order).toEqual({ id: "ord_cart", amount: 13900, currency: "EUR" });
    // Default policy: allow or confirm, never block.
    expect(["allow", "confirm"]).toContain(a.decision);
    expect(a).not.toHaveProperty("suggested_action");
    expect(a.legitimacy).toEqual({ evaluated: false, score: null, reasons: [] });
    expect(a.intent).toEqual({ status: "not_evaluated", score: null, violations: [] });
    expect(a.evidence_id).toBeNull();
    const [row] = await db.admin`SELECT decision, intent_ref FROM assessments WHERE assessment_id = ${a.assessment_id}`;
    expect(row).toEqual({ decision: a.decision, intent_ref: "in_demo.1" });
    const history = await db.admin`SELECT decision, intent_status, final FROM decisions WHERE assessment_id = ${a.assessment_id}`;
    expect(history).toEqual([{ decision: a.decision, intent_status: "not_evaluated", final: false }]);
    // The assess event keeps the cart for the later checks.
    const [ev] = await db.admin`SELECT data FROM merchant_events WHERE merchant_id = ${A.id} AND kind = 'assess' AND data->'order'->>'id' = 'ord_cart'`;
    expect(ev!.data.order.items[0].sku).toBe("dark-70");
    // Without an intent_ref the intent is not provided.
    const plain = await server(A, "POST", "/v1/assess", { order: { id: "ord_plain", amount: 100, currency: "EUR" }, request: { ip: "203.0.113.7", user_agent: CHROME, headers: {} } });
    expect(plain.json().intent.status).toBe("not_provided");
  });

  it("the policy sets the decision per situation; block only where the merchant chooses it", async () => {
    // A user-agent that claims ChatGPT-User from an IP outside OpenAI's published ranges: spoofed.
    const spoofUa = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot";
    const assess = (id: string) => server(A, "POST", "/v1/assess", { order: { id, amount: 2500, currency: "EUR" }, request: { ip: "198.51.100.23", user_agent: spoofUa, headers: {} } });
    const before = (await assess("ord_spoof_1")).json();
    expect(matches("Assessment", before)).toBe(true);
    expect(before.decision).toBe("confirm");
    expect((await dash(A, "GET", "/m/api/policy")).json().policy.spoofed_agent).toBe("confirm");
    expect((await dash(A, "PUT", "/m/api/policy", { spoofed_agent: "block" })).statusCode).toBe(200);
    const after = (await assess("ord_spoof_2")).json();
    expect(matches("Assessment", after)).toBe(true);
    expect(after.decision).toBe("block");
    expect((await dash(A, "PUT", "/m/api/policy", { spoofed_agent: "review" })).statusCode).toBe(400);
    expect((await dash(A, "PUT", "/m/api/policy", {})).statusCode).toBe(200);
    expect((await assess("ord_spoof_3")).json().decision).toBe("confirm");
  });

  it("evidence entries are append-only and expire by whole order", async () => {
    const add = (order: string, seq: number, daysAgo: number) => db.admin`
      INSERT INTO evidence_entries (merchant_id, livemode, order_id, seq, kind, payload, payload_hash, entry_hash, created_at)
      VALUES (${A.id}, false, ${order}, ${seq}, 'test', '{}'::jsonb, 'p', 'e', now() - make_interval(days => ${daysAgo}))`;
    await add("ev_old", 0, 600); await add("ev_old", 1, 590);
    await add("ev_mixed", 0, 600); await add("ev_mixed", 1, 10);
    await expect(db.admin`UPDATE evidence_entries SET kind = 'changed' WHERE order_id = 'ev_old'`).rejects.toThrow(/append-only/);
    await runRetention(db.admin);
    const left = await db.admin`SELECT order_id, count(*)::int AS n FROM evidence_entries WHERE merchant_id = ${A.id} GROUP BY 1 ORDER BY 1`;
    expect(left).toEqual([{ order_id: "ev_mixed", n: 2 }]);
  });

  it("server endpoints: errors follow the contract", async () => {
    expect((await app.inject({ method: "POST", url: "/v1/assess", payload: {} })).json().error.code).toBe("invalid_key");
    expect((await server({ sk: A.pk }, "POST", "/v1/assess", {})).json().error.code).toBe("wrong_key_type");
    expect((await server(A, "POST", "/v1/assess", { order: {} })).statusCode).toBe(400);
    const mismatch = await server(A, "GET", "/v1/integration/status", undefined, { "uhoney-merchant": B.id });
    expect(mismatch.statusCode).toBe(403);
    expect(mismatch.json().error.code).toBe("merchant_mismatch");
    expect(matches("Error", mismatch.json())).toBe(true);
  });

  it("server calls record when the secret key was last used", async () => {
    await new Promise((r) => setTimeout(r, 100));
    const [k] = await db.admin`SELECT last_used_at FROM api_keys WHERE merchant_id = ${A.id} AND kind = 'secret' AND revoked_at IS NULL ORDER BY created_at LIMIT 1`;
    expect(k!.last_used_at).not.toBeNull();
  });

  it("feedback attaches to the order's assessment", async () => {
    const r = await server(A, "POST", "/v1/feedback", { order_id: "ord_1", outcome: "confirmed_human" });
    expect(r.statusCode).toBe(202);
    expect(r.json()).toEqual({ received: true, assessment_id: A.assessment });
    expect((await server(A, "POST", "/v1/feedback", { order_id: "nope", outcome: "fraud" })).statusCode).toBe(404);
  });

  it("the scoring worker stores visits and the dashboard shows them", async () => {
    const res = await runScoringTick(db.admin, new Date(Date.now() - 3600_000));
    expect(res.sessions).toBeGreaterThan(0);
    const visits = (await dash(A, "GET", "/m/api/visits")).json().visits;
    expect(visits.length).toBeGreaterThanOrEqual(2);
    expect(visits.every((v: any) => v.merchant_id === A.id)).toBe(true);
    const browsing = visits.find((v: any) => v.page_count >= 3);
    expect(browsing.reached_pay).toBe(true);
    const detail = await dash(A, "GET", `/m/api/visits/${browsing.visit_id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.json().merchant.timeline.length).toBeGreaterThan(3);
    const ov = (await dash(A, "GET", "/m/api/overview")).json();
    expect(ov.totals.visits).toBe(visits.length);
    const [assessed] = await db.admin`SELECT count(*)::int AS n FROM assessments WHERE merchant_id = ${A.id} AND NOT livemode`;
    expect(ov.orders.assessed).toBe(assessed!.n);
    expect(assessed!.n).toBeGreaterThanOrEqual(3);
  });

  it("webhooks are signed with the endpoint's secret and recorded as delivered", async () => {
    const ep = await dash(A, "POST", "/m/api/webhooks", { url: "https://hooks.alpha.test/uhoney", mode: "test" });
    expect(ep.statusCode).toBe(201);
    const secret = ep.json().secret;
    expect((await dash(A, "POST", `/m/api/webhooks/${ep.json().endpoint_id}/test`)).statusCode).toBe(202);
    const sent: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
    const r = await dispatchDue(db.admin, { encryptionKey: "e".repeat(64), send: async (o: any) => { sent.push(o); return { status: 200, body: "" }; } });
    expect(r.sent).toBe(1);
    expect(sent[0]!.url).toBe("https://hooks.alpha.test/uhoney");
    expect(verifySignature(secret, sent[0]!.body, sent[0]!.headers["uhoney-signature"])).toBe(true);
    expect(matches("AssessmentUpdatedEvent", JSON.parse(sent[0]!.body))).toBe(true);
  });

  it("integration status reports every check", async () => {
    const r = await server(A, "GET", "/v1/integration/status");
    expect(r.statusCode).toBe(200);
    const s = r.json();
    expect(matches("IntegrationStatus", s)).toBe(true);
    const byId = Object.fromEntries(s.checks.map((c: any) => [c.id, c.status]));
    expect(byId).toMatchObject({ key_valid: "pass", tag_seen: "pass", token_issued: "pass", pay_event_seen: "pass", assess_called: "pass", assess_headers: "fail", webhook_delivered: "pass", domain_verified: "not_applicable" });
    expect(s.all_passed).toBe(false);
  });

  it("merchants never see each other's data", async () => {
    expect((await server(B, "GET", `/v1/assessments/${A.assessment}`)).statusCode).toBe(404);
    expect((await dash(B, "GET", "/m/api/visits")).json().visits).toEqual([]);
    expect((await dash(B, "GET", "/m/api/orders")).json().orders).toEqual([]);
    expect((await dash(B, "GET", `/m/api/orders/${A.assessment}`)).statusCode).toBe(404);
    const aVisit = (await dash(A, "GET", "/m/api/visits")).json().visits[0].visit_id;
    expect((await dash(B, "GET", `/m/api/visits/${aVisit}`)).statusCode).toBe(404);
    expect((await dash(B, "POST", "/m/api/feedback", {})).statusCode).toBe(404);
    expect((await server(B, "POST", "/v1/feedback", { assessment_id: A.assessment, outcome: "fraud" })).statusCode).toBe(404);
    // B's site key cannot write into A's session.
    const r = await collect(B, { kind: "page", session_token: A.token, pl: "pv_bbbbbbbbbbbb", path: "/" });
    expect(r.statusCode).toBe(200);
    const aSessions = await db.admin`SELECT DISTINCT session_id FROM merchant_events WHERE merchant_id = ${B.id}`;
    const aSession = await db.admin`SELECT DISTINCT session_id FROM merchant_events WHERE merchant_id = ${A.id} AND kind = 'page'`;
    expect(aSessions.map((x) => x.session_id)).not.toContain(aSession[0]!.session_id);
  });

  it("admins see all merchants and can filter to one; the internal API is hidden without its token", async () => {
    expect((await app.inject({ method: "GET", url: "/internal/merchants" })).statusCode).toBe(404);
    const all = (await internal("GET", "/internal/visits")).json().visits;
    expect(new Set(all.map((v: any) => v.merchant_id))).toEqual(new Set([A.id, B.id].filter((id) => all.some((v: any) => v.merchant_id === id))));
    const onlyA = (await internal("GET", `/internal/visits?merchant_id=${A.id}`)).json().visits;
    expect(onlyA.length).toBeGreaterThan(0);
    expect(onlyA.every((v: any) => v.merchant_id === A.id)).toBe(true);
    expect((await internal("GET", "/internal/visits?merchant_id=bad")).statusCode).toBe(404);
    const merchants = (await internal("GET", "/internal/merchants")).json().merchants;
    expect(merchants.map((m: any) => m.merchant_id).sort()).toEqual([A.id, B.id].sort());
  });

  it("roles: an analyst can read but not change keys", async () => {
    const inv = await dash(A, "POST", "/m/api/team/invites", { email: "analyst@alpha.test", role: "analyst" });
    expect(inv.statusCode).toBe(201);
    const token = inv.json().invite_url.split("/m/invite/")[1];
    const acc = await app.inject({ method: "POST", url: `/m/api/invites/${token}/accept`, payload: { name: "Ana", password: "another long password", accept_terms: true } });
    const analyst = { cookie: cookieHeader(acc), csrf: acc.json().csrf };
    A.analyst = analyst;
    expect((await dash(analyst, "GET", "/m/api/visits")).statusCode).toBe(200);
    expect((await dash(analyst, "POST", "/m/api/keys", { kind: "secret", mode: "test" })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/m/api/keys", payload: { kind: "secret", mode: "test" }, headers: { cookie: analyst.cookie } })).statusCode).toBe(403);
  });

  it("live keys need a verified domain; login works and logout ends the session", async () => {
    const live = await dash(A, "POST", "/m/api/keys", { kind: "secret", mode: "live" });
    expect(live.statusCode).toBe(400);
    const bad = await app.inject({ method: "POST", url: "/m/api/auth/login", payload: { email: "owner@alpha.test", password: "wrong password!!" } });
    expect(bad.statusCode).toBe(401);
    const ok = await app.inject({ method: "POST", url: "/m/api/auth/login", payload: { email: "OWNER@alpha.test", password: "correct horse battery" } });
    expect(ok.statusCode).toBe(200);
    const s = { cookie: cookieHeader(ok), csrf: ok.json().csrf };
    expect((await dash(s, "GET", "/m/api/auth/me")).json().merchant.id).toBe(A.id);
    await dash(s, "POST", "/m/api/auth/logout");
    expect((await dash(s, "GET", "/m/api/auth/me")).statusCode).toBe(401);
  });

  it("the documented Node helper works against the real API", async () => {
    process.env.UHONEY_SECRET_KEY = A.sk;
    process.env.UHONEY_API_URL = "https://api.example.test";
    const helper: any = await import("../../../docs/integrate/snippets/node/uhoney.mjs");
    const viaInject = async (url: string, init: any) => {
      const r = await app.inject({ method: init.method, url: new URL(url).pathname, payload: init.body, headers: init.headers });
      return new Response(r.body, { status: r.statusCode, headers: { "content-type": "application/json" } });
    };
    const a = await helper.assessOrder({ sessionToken: A.token, order: { id: "ord_helper", amount: 2500, currency: "eur" }, ip: "203.0.113.8", headers: { "user-agent": CHROME, accept: "text/html", "accept-language": "en", "sec-fetch-site": "same-origin", cookie: "x=1" }, method: "POST", path: "/checkout", host: "localhost:3000", fetchImpl: viaInject });
    expect(matches("Assessment", a)).toBe(true);
    expect(a.order).toEqual({ id: "ord_helper", amount: 2500, currency: "EUR" });
    const status = (await server(A, "GET", "/v1/integration/status")).json();
    expect(status.checks.find((c: any) => c.id === "assess_headers").status).toBe("pass");
  });

  it("suspending a merchant revokes its keys and sessions", async () => {
    expect((await internal("POST", `/internal/merchants/${B.id}/status`, { status: "suspended" })).statusCode).toBe(200);
    expect((await server(B, "GET", "/v1/integration/status")).json().error.code).toBe("key_revoked");
    expect((await dash(B, "GET", "/m/api/auth/me")).statusCode).toBe(401);
  });

  it("records who opened the public merchant pages, visible to admins only", async () => {
    await app.inject({ method: "GET", url: "/merchants", headers: { "user-agent": CHROME, referer: "https://wa.me/" }, remoteAddress: "198.51.100.23" });
    await app.inject({ method: "GET", url: "/integrate/v1/agent.md", headers: { "user-agent": "Mozilla/5.0 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)" }, remoteAddress: "198.51.100.24" });
    await app.inject({ method: "GET", url: "/v1/tag.js" });
    await new Promise((r) => setTimeout(r, 200));
    const r = await internal("GET", "/internal/page-hits?days=1");
    expect(r.statusCode).toBe(200);
    const d = r.json();
    expect(d.hits.map((h: any) => h.path).sort()).toEqual(["/integrate/v1/agent.md", "/merchants"]);
    const guide = d.hits.find((h: any) => h.path === "/merchants");
    expect(guide).toMatchObject({ ip: "198.51.100.23", agent: null, referrer: "https://wa.me/" });
    expect(d.hits.find((h: any) => h.path === "/integrate/v1/agent.md").agent).toBe("chatgpt-user");
    expect(d.agents.map((a: any) => a.agent)).toContain("chatgpt-user");
    await expect(db.app`SELECT * FROM public_page_hits`).rejects.toThrow(/permission denied/);
    expect((await app.inject({ method: "GET", url: "/internal/page-hits" })).statusCode).toBe(404);
  });

  it("site alerts: agent file, guide and access requests, one per IP and kind, ignored IPs skipped", async () => {
    // onboard() sent two access requests (beforeAll): one alert each, company name only.
    let r = (await internal("GET", "/internal/site-alerts")).json();
    expect(r.push_configured).toBe(false);
    expect(r.alerts.filter((a: any) => a.kind === "access_request").map((a: any) => a.company).sort()).toEqual(["alpha", "bravo"]);
    expect(JSON.stringify(r.alerts)).not.toContain("owner@");
    // The agent.md fetch in the page-hits test raised one; fetching again from the same IP doesn't.
    await app.inject({ method: "GET", url: "/integrate/v1/agent.md", remoteAddress: "198.51.100.24" });
    await app.inject({ method: "GET", url: "/docs/integrate", remoteAddress: "198.51.100.24" });
    await app.inject({ method: "GET", url: "/integrate/v1/uhoney.mjs", remoteAddress: "198.51.100.24" });
    await new Promise((res) => setTimeout(res, 200));
    r = (await internal("GET", "/internal/site-alerts")).json();
    const from = r.alerts.filter((a: any) => a.ip === "198.51.100.24");
    expect(from.map((a: any) => a.kind).sort()).toEqual(["agent_file", "developer_guide"]);
    expect(from.find((a: any) => a.kind === "agent_file").agent).toBe("chatgpt-user");
    const count = (await internal("GET", `/internal/site-alerts/count?since=${encodeURIComponent(new Date(Date.now() - 60_000).toISOString())}`)).json();
    expect(count.new_count).toBe(r.alerts.length);
    expect((await internal("GET", `/internal/site-alerts/count?since=${encodeURIComponent(new Date(Date.now() + 1000).toISOString())}`)).json().new_count).toBe(0);
    expect((await app.inject({ method: "GET", url: "/internal/site-alerts" })).statusCode).toBe(404);

    // Push: ntfy-style plain text, Slack JSON; ignored IPs and ranges never alert.
    const sent: Array<{ url: string; init: any }> = [];
    const fake = (async (url: string, init: any) => { sent.push({ url, init }); return new Response("ok"); }) as any;
    const cfg = { url: "https://ntfy.example.test/topic", ignore: parseIgnoreList("192.0.2.1, 203.0.113.0/24"), linkUrl: "https://admin.example.test/merchants" };
    const base = { kind: "agent_file" as const, path: "/integrate/v1/agent.md", country: "PL", network: "TC DATACENTER", userAgent: "x", agent: null };
    expect(await raiseAlert(db.admin, cfg, { ...base, ip: "192.0.2.1" }, fake)).toBe(false);
    expect(await raiseAlert(db.admin, cfg, { ...base, ip: "203.0.113.77" }, fake)).toBe(false);
    expect(await raiseAlert(db.admin, cfg, { ...base, ip: "192.0.2.9" }, fake)).toBe(true);
    expect(await raiseAlert(db.admin, cfg, { ...base, ip: "192.0.2.9" }, fake)).toBe(false);
    expect(await raiseAlert(db.admin, { ...cfg, url: "https://hooks.slack.com/services/T/B/x" }, { ...base, ip: "192.0.2.10", kind: "access_request", company: "Café ünïcode <!channel>" }, fake)).toBe(true);
    expect(sent).toHaveLength(2);
    expect(sent[0]!.init.headers.title).toBe("uHoney: Agent file read");
    expect(sent[0]!.init.body).toContain("192.0.2.9 · PL · TC DATACENTER · browser");
    expect(sent[0]!.init.body).toContain("https://admin.example.test/merchants");
    expect(JSON.parse(sent[1]!.init.body).text).toContain("New access request - Café ünïcode &lt;!channel&gt;");
    const [row] = await db.admin`SELECT delivered_at FROM public_site_alerts WHERE ip = '192.0.2.9'`;
    expect(row!.delivered_at).not.toBeNull();
    expect(() => parseIgnoreList("not-an-ip")).toThrow(/MERCHANT_ALERT_IGNORE_IPS/);
    await expect(db.app`SELECT * FROM public_site_alerts`).rejects.toThrow(/permission denied/);
  });

  it("lab links on merchant sites: labelled visits for admins, hidden from merchants", async () => {
    const lab = signLabToken("claude-chrome-uchoco-1", Math.floor(Date.now() / 1000) + 3600, LAB_SECRET);
    const p = await collect(A, { kind: "page", pl: "pv_labrun00001", path: "/products/9", lab });
    const st = p.json().session_token;
    await collect(A, { kind: "behavior", session_token: st, pl: "pv_labrun00001", path: "/products/9", lab, data: { clicks: [] } });
    const a = await server(A, "POST", "/v1/assess", { session_token: st, order: { id: "ord_lab_1", amount: 990, currency: "EUR" }, request: { ip: "203.0.113.50", user_agent: CHROME, headers: { accept: "*/*", "accept-language": "en", "sec-fetch-site": "same-origin" } } });
    expect(a.statusCode).toBe(200);
    const [ev] = await db.admin`SELECT lab_label, lab_verified FROM merchant_events WHERE kind = 'assess' AND data->'order'->>'id' = 'ord_lab_1'`;
    expect(ev).toMatchObject({ lab_label: "claude-chrome-uchoco-1", lab_verified: true });
    await runScoringTick(db.admin, new Date(Date.now() - 3600_000));
    const runs = (await internal("GET", "/internal/lab-visits?labels=claude-chrome-uchoco-1,other")).json().runs;
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ label: "claude-chrome-uchoco-1", visits: 1, sites: ["alpha"] });
    const adminVisits = (await internal("GET", `/internal/visits?merchant_id=${A.id}&lab=1`)).json().visits;
    expect(adminVisits.map((v: any) => v.lab_label)).toEqual(["claude-chrome-uchoco-1"]);
    const merchantVisits = (await dash(A, "GET", "/m/api/visits")).json().visits;
    expect(merchantVisits.every((v: any) => !("lab_label" in v))).toBe(true);
    // A forged token counts as claimed, never verified.
    const fr = await collect(A, { kind: "page", pl: "pv_labrun00002", path: "/", lab: "claude-chrome-uchoco-1~9999999999~forgedforgedforgedforg" });
    expect(fr.statusCode, fr.body).toBe(200);
    const [forged] = await db.admin`SELECT lab_verified FROM merchant_events WHERE page_view_id = 'pv_labrun00002'`;
    expect(forged!.lab_verified).toBe(false);
  });

  it("orders from verified lab runs get their known outcome once final, once, without lab detail for merchants", async () => {
    const [a] = await db.admin`SELECT assessment_id FROM assessments WHERE order_id = 'ord_lab_1'`;
    const id = a!.assessment_id as string;
    // Kinds arrive from admin-api; the order isn't final yet, so nothing is recorded.
    const sync = await internal("POST", "/internal/lab-runs", { runs: [{ label: "claude-chrome-uchoco-1", kind: "agent" }, { label: "human-safari-1", kind: "human" }] });
    expect(sync.json()).toEqual({ stored: 2, outcomes_recorded: 0 });
    expect((await internal("POST", "/internal/lab-runs", { runs: [{ label: "x", kind: "robot" }] })).statusCode).toBe(400);
    await db.admin`UPDATE assessments SET final = true WHERE assessment_id = ${id}`;
    await runScoringTick(db.admin, new Date());
    const fb = await db.admin`SELECT outcome, note, source, actor FROM feedback WHERE assessment_id = ${id}`;
    expect(fb).toEqual([{ outcome: "confirmed_agent", note: "Lab run claude-chrome-uchoco-1", source: "lab", actor: "uhoney" }]);
    // Idempotent.
    expect((await internal("POST", "/internal/lab-runs", { runs: [{ label: "claude-chrome-uchoco-1", kind: "agent" }] })).json().outcomes_recorded).toBe(0);
    const merchantView = (await dash(A, "GET", `/m/api/orders/${id}?mode=test`)).json();
    expect(merchantView.feedback).toEqual([expect.objectContaining({ outcome: "confirmed_agent", source: "lab", note: null, actor: "uHoney" })]);
    const orders = (await dash(A, "GET", "/m/api/orders?mode=test")).json().orders;
    expect(orders.find((o: any) => o.assessment_id === id).outcome).toBe("confirmed_agent");
  });

  it("merchant test runs: created in /m or by an admin, labelled visits and orders, seen by both", async () => {
    // Start page must be on one of the merchant's domains (localhost is fine for development).
    expect((await dash(A, "POST", "/m/api/lab-runs", { kind: "agent", agent: "claude_in_chrome", start_url: "https://elsewhere.example/" })).statusCode).toBe(400);
    expect((await dash(A.analyst, "POST", "/m/api/lab-runs", { kind: "agent", start_url: "http://localhost:3000/" })).statusCode).toBe(403);
    const cr = await dash(A, "POST", "/m/api/lab-runs", { kind: "agent", agent: "claude_in_chrome", agent_mode: "default", start_url: "http://localhost:3000/products/9?lab=old#x", scenario: "buy 2 bars" });
    expect(cr.statusCode, cr.body).toBe(201);
    const run = cr.json().run;
    expect(run).toMatchObject({ merchant_id: A.id, kind: "agent", agent: "claude_in_chrome", created_by_kind: "merchant", created_by: "user:owner@alpha.test", start_url: "http://localhost:3000/products/9" });
    expect(run.label).toMatch(new RegExp(`^m\\.${A.id}\\.claude-in-chrome-[a-z0-9]{6}$`));
    const link = new URL(cr.json().link);
    const lab = link.searchParams.get("lab")!;
    expect(lab.startsWith(`${run.label}~`)).toBe(true);

    // The agent shops through the link: page, behaviour, then Pay.
    const p = await collect(A, { kind: "page", pl: "pv_mrun0000001", path: "/products/9", lab });
    const st = p.json().session_token;
    await collect(A, { kind: "event", session_token: st, pl: "pv_mrun0000001", path: "/checkout", lab, data: { name: "pay_clicked", order_id: "ord_mrun_1" } });
    const a = await server(A, "POST", "/v1/assess", { session_token: st, order: { id: "ord_mrun_1", amount: 3995, currency: "EUR" }, request: { ip: "203.0.113.51", user_agent: CHROME, headers: { accept: "*/*", "accept-language": "en", "sec-fetch-site": "same-origin" } } });
    expect(a.statusCode).toBe(200);
    // Another merchant's run label never verifies on A's site key.
    const foreign = signLabToken(`m.mer_ABCDEFGH.claude-01`, Math.floor(Date.now() / 1000) + 3600, LAB_SECRET);
    await collect(A, { kind: "page", pl: "pv_mrun0000002", path: "/", lab: foreign });
    const [fe] = await db.admin`SELECT lab_verified FROM merchant_events WHERE page_view_id = 'pv_mrun0000002'`;
    expect(fe!.lab_verified).toBe(false);

    await runScoringTick(db.admin, new Date(Date.now() - 3600_000));
    const [as] = await db.admin`SELECT assessment_id FROM assessments WHERE order_id = 'ord_mrun_1'`;
    await db.admin`UPDATE assessments SET final = true WHERE assessment_id = ${as!.assessment_id}`;
    await runScoringTick(db.admin, new Date());

    // The merchant sees its run with the visit, the order and its outcome, and its own label on visits.
    const mine = (await dash(A, "GET", "/m/api/lab-runs")).json();
    expect(mine).toMatchObject({ enabled: true, can_create: true });
    const r = mine.runs.find((x: any) => x.label === run.label);
    expect(r).toMatchObject({ status: "open", visits: 1, orders: 1, outcomes: ["confirmed_agent"], coverage: 1 });
    expect(r.link).toContain("lab=");
    const analystView = (await dash(A.analyst, "GET", "/m/api/lab-runs")).json();
    expect(analystView.can_create).toBe(false);
    expect(analystView.runs.find((x: any) => x.label === run.label).link).toBeNull();
    const runVisits = (await dash(A, "GET", `/m/api/visits?run=${run.label}`)).json().visits;
    expect(runVisits.map((v: any) => v.test_run)).toEqual([run.label]);
    const labOnly = (await dash(A, "GET", "/m/api/visits?lab=1")).json().visits;
    expect(labOnly.every((v: any) => v.test_run?.startsWith(`m.${A.id}.`))).toBe(true);
    // uHoney's own lab label stays hidden from the merchant.
    expect((await dash(A, "GET", "/m/api/visits")).json().visits.some((v: any) => v.test_run === "claude-chrome-uchoco-1")).toBe(false);
    const order = (await dash(A, "GET", `/m/api/orders/${as!.assessment_id}?mode=test`)).json();
    // Orders from a test run say so: the merchant sees its own run; the admin sees every run.
    expect(order.test_run).toBe(run.label);
    expect(order).not.toHaveProperty("test_run_by_merchant");
    expect((await dash(A, "GET", "/m/api/orders?mode=test")).json().orders.find((o: any) => o.order_id === "ord_mrun_1")?.test_run).toBe(run.label);
    const mLab = (await dash(A, "GET", "/m/api/orders?mode=test&lab=1")).json().orders;
    expect(mLab.map((o: any) => o.order_id)).toContain("ord_mrun_1");
    expect(mLab.every((o: any) => o.test_run)).toBe(true);
    expect(mLab.length).toBeLessThan((await dash(A, "GET", "/m/api/orders?mode=test")).json().orders.length);
    expect((await internal("GET", `/internal/orders?merchant_id=${A.id}&mode=test`)).json().orders.find((o: any) => o.order_id === "ord_mrun_1")?.test_run).toBe(run.label);
    // "Test runs only" / one run filters orders and the overview, not just the visit list.
    const allOrders = (await internal("GET", `/internal/orders?merchant_id=${A.id}&mode=test`)).json().orders;
    const labOrders = (await internal("GET", `/internal/orders?merchant_id=${A.id}&mode=test&lab=1`)).json().orders;
    expect(labOrders.length).toBeGreaterThan(0);
    expect(labOrders.length).toBeLessThan(allOrders.length);
    expect(labOrders.every((o: any) => o.test_run)).toBe(true);
    expect((await internal("GET", `/internal/orders?merchant_id=${A.id}&mode=test&run=${run.label}`)).json().orders.map((o: any) => o.order_id)).toEqual(["ord_mrun_1"]);
    const ovAll = (await internal("GET", `/internal/overview?merchant_id=${A.id}&mode=test`)).json();
    const ovRun = (await internal("GET", `/internal/overview?merchant_id=${A.id}&mode=test&run=${run.label}`)).json();
    const runVisitCount = (await internal("GET", `/internal/visits?merchant_id=${A.id}&mode=test&run=${run.label}`)).json().visits.length;
    expect(ovRun.totals.visits).toBe(runVisitCount);
    expect(ovRun.totals.visits).toBeLessThan(ovAll.totals.visits);
    expect(ovRun.orders.assessed).toBe(1);
    expect(order.feedback).toEqual([expect.objectContaining({ outcome: "confirmed_agent", source: "lab", note: `Lab run ${run.label}`, actor: "uHoney" })]);

    // A uHoney admin creates a manual (human) run for the merchant; the admin sees every run, the
    // merchant only the runs it created.
    const ar = await internal("POST", `/internal/merchants/${A.id}/lab-runs`, { kind: "human", start_url: "http://localhost:3000/", ttl_days: 1 });
    expect(ar.statusCode, ar.body).toBe(201);
    expect(ar.json().run).toMatchObject({ kind: "human", agent: null, created_by_kind: "uhoney", created_by: "admin:tester" });
    expect(ar.json().run.label).toMatch(new RegExp(`^m\\.${A.id}\\.manual-`));
    const adminRuns = (await internal("GET", `/internal/merchant-lab-runs?merchant_id=${A.id}`)).json().runs.map((x: any) => x.label);
    expect(adminRuns).toEqual(expect.arrayContaining([run.label, ar.json().run.label]));
    const merchantRuns = (await dash(A, "GET", "/m/api/lab-runs")).json().runs.map((x: any) => x.label);
    expect(merchantRuns).toContain(run.label);
    expect(merchantRuns).not.toContain(ar.json().run.label);
    expect((await dash(A, "GET", `/m/api/lab-runs/${ar.json().run.label}`)).statusCode).toBe(404);
    expect((await dash(A, "POST", `/m/api/lab-runs/${ar.json().run.label}/close`)).statusCode).toBe(404);
    // Run detail: the merchant's own run with its visits; another merchant's label is not found.
    const own = await dash(A, "GET", `/m/api/lab-runs/${run.label}`);
    expect(own.statusCode, own.body).toBe(200);
    expect(own.json().run.label).toBe(run.label);
    expect(own.json().visits.length).toBeGreaterThan(0);
    expect(own.json().visits.every((v: any) => v.test_run === run.label && !("lab_label" in v))).toBe(true);
    expect((await dash(A, "GET", `/m/api/lab-runs/m.mer_ABCDEFGH.nope-000000`)).statusCode).toBe(404);
    expect((await internal("GET", `/internal/merchant-lab-runs/${ar.json().run.label}`)).json().run.created_by_kind).toBe("uhoney");

    // The merchant's server forwards the uhoney_lab cookie at Pay. uHoney uses it only when no beacon
    // of the session arrived (tag blocked): here there is no session at all.
    const payReq = { ip: "203.0.113.52", user_agent: CHROME, headers: { accept: "*/*", "accept-language": "en" } };
    const a2 = await server(A, "POST", "/v1/assess", { lab, order: { id: "ord_mrun_2", amount: 990, currency: "EUR" }, request: payReq });
    expect(a2.statusCode, a2.body).toBe(200);
    const [ev2] = await db.admin`SELECT lab_label, lab_verified FROM merchant_events WHERE kind = 'assess' AND data->'order'->>'id' = 'ord_mrun_2'`;
    expect(ev2).toMatchObject({ lab_label: run.label, lab_verified: true });
    // A leftover cookie from an earlier test: this session's beacons arrived without a run, so the
    // shopper didn't come through the run link and the order is not labelled.
    const p2 = await collect(A, { kind: "page", pl: "pv_mrun0000004", path: "/checkout" });
    const a3 = await server(A, "POST", "/v1/assess", { session_token: p2.json().session_token, lab, order: { id: "ord_mrun_3", amount: 990, currency: "EUR" }, request: payReq });
    expect(a3.statusCode, a3.body).toBe(200);
    const [ev3] = await db.admin`SELECT lab_label, lab_verified FROM merchant_events WHERE kind = 'assess' AND data->'order'->>'id' = 'ord_mrun_3'`;
    expect(ev3).toMatchObject({ lab_label: null, lab_verified: false });

    // Paging: newest first, a cursor to the next page, no overlap.
    expect((await dash(A, "POST", "/m/api/lab-runs", { kind: "human", start_url: "http://localhost:3000/" })).statusCode).toBe(201);
    const page1 = (await dash(A, "GET", "/m/api/lab-runs?limit=1")).json();
    expect(page1.runs).toHaveLength(1);
    expect(page1.next_before).toBeTruthy();
    const page2 = (await dash(A, "GET", `/m/api/lab-runs?limit=1&before=${encodeURIComponent(page1.next_before)}`)).json();
    expect(page2.runs).toHaveLength(1);
    expect(page2.runs[0].label).not.toBe(page1.runs[0].label);
    expect(new Date(page2.runs[0].created_at).getTime()).toBeLessThan(new Date(page1.runs[0].created_at).getTime());
    const all = (await internal("GET", `/internal/merchant-lab-runs?merchant_id=${A.id}&limit=50`)).json();
    expect(all.next_before).toBeNull();

    // Closing a run stops its link from labelling new visits.
    expect((await dash(A.analyst, "POST", `/m/api/lab-runs/${run.label}/close`)).statusCode).toBe(403);
    expect((await dash(A, "POST", `/m/api/lab-runs/${run.label}/close`)).statusCode).toBe(200);
    await collect(A, { kind: "page", pl: "pv_mrun0000003", path: "/", lab });
    const [closed] = await db.admin`SELECT lab_label, lab_verified FROM merchant_events WHERE page_view_id = 'pv_mrun0000003'`;
    expect(closed).toMatchObject({ lab_label: run.label, lab_verified: false });
    const audit = await db.admin`SELECT action FROM merchant_audit WHERE merchant_id = ${A.id} AND action LIKE 'lab_run.%' ORDER BY created_at`;
    expect(audit.map((x: any) => x.action)).toEqual(["lab_run.created", "lab_run.created", "lab_run.created", "lab_run.closed"]);
  });

  it("training dataset: features on visits, run results, and test-run data kept past retention", async () => {
    const run = (await dash(A, "GET", "/m/api/lab-runs")).json().runs.find((r: any) => r.kind === "agent" && r.visits > 0);
    expect(run).toBeTruthy();
    // C. Every scored visit carries its feature vector and version.
    const [fv] = await db.admin`SELECT features, feature_version FROM merchant_visits WHERE lab_label = ${run.label} LIMIT 1`;
    expect(fv!.feature_version).toBe("f1");
    expect(fv!.features.client_fp_beacons ?? fv!.features.req_count ?? Object.keys(fv!.features).length).toBeGreaterThanOrEqual(0);
    expect(Object.keys(fv!.features).some((k) => k.startsWith("sig_") || k.startsWith("chk_") || k.startsWith("client_"))).toBe(true);
    expect(fv!.features).not.toHaveProperty("probability");
    // Visits scored before features existed get them from the backfill, without being re-scored.
    const [{ n: visitsBefore }] = await db.admin`SELECT count(*)::int AS n FROM merchant_visits` as any;
    await db.admin`UPDATE merchant_visits SET features = NULL, feature_version = NULL WHERE lab_label = ${run.label}`;
    const bf = await backfillFeatures(db.admin as any);
    expect(bf.updated).toBeGreaterThan(0);
    const [again] = await db.admin`SELECT features, feature_version FROM merchant_visits WHERE lab_label = ${run.label} LIMIT 1`;
    expect(again!.feature_version).toBe("f1");
    expect(again!.features).toEqual(fv!.features);
    const [{ n: visitsAfter }] = await db.admin`SELECT count(*)::int AS n FROM merchant_visits` as any;
    expect(visitsAfter).toBe(visitsBefore);

    // B. The Manager reports what happened; it shows on the run.
    const res = await internal("POST", `/internal/merchant-lab-runs/${run.label}/result`, {
      agent_location: "cloud", browser: "Perplexity cloud browser", flow: "specific", outcome: "completed", interventions: 1,
      verdict: "pass", order_id: "UC-1", payment_ref: "pi_1", amount_cents: 3995, prompt: "buy 2 packs", transcript: "done", run_log: "t0 start", details: { asn: "AS7922" },
    });
    expect(res.statusCode, res.body).toBe(201);
    expect((await internal("POST", `/internal/merchant-lab-runs/${run.label}/result`, { verdict: "great" })).statusCode).toBe(400);
    expect((await internal("POST", "/internal/merchant-lab-runs/m.mer_ABCDEFGH.nope-000000/result", { verdict: "pass" })).statusCode).toBe(404);
    const listed = (await internal("GET", `/internal/merchant-lab-runs?merchant_id=${A.id}`)).json().runs.find((r: any) => r.label === run.label);
    expect(listed).toMatchObject({ result_agent_location: "cloud", result_verdict: "pass", result_interventions: 1, result_order_id: "UC-1" });
    // Run detail: the admin gets the full result (transcript, prompt, log); the merchant only what happened.
    const adminDetail = (await internal("GET", `/internal/merchant-lab-runs/${run.label}`)).json();
    expect(adminDetail.result).toMatchObject({ verdict: "pass", outcome: "completed", transcript: "done", prompt: "buy 2 packs", run_log: "t0 start" });
    const merchantDetail = (await dash(A, "GET", `/m/api/lab-runs/${run.label}`)).json();
    expect(merchantDetail.result).toMatchObject({ verdict: "pass", outcome: "completed", order_id: "UC-1" });
    for (const k of ["transcript", "prompt", "run_log", "details", "payment_ref", "reported_by"]) expect(merchantDetail.result).not.toHaveProperty(k);
    // Merchants can read their runs' results, never write them.
    expect((await dash(A, "POST", `/internal/merchant-lab-runs/${run.label}/result`, { verdict: "fail" })).statusCode).toBe(404);

    // A. Past retention: a test run's sessions (all their events and visits) stay; other traffic goes.
    const throwaway = await collect(A, { kind: "page", pl: "pv_retention01", path: "/old" });
    expect(throwaway.statusCode).toBe(200);
    const [old] = await db.admin`SELECT session_id FROM merchant_events WHERE page_view_id = 'pv_retention01'`;
    const runSessions = db.admin`SELECT DISTINCT session_id FROM merchant_events WHERE lab_label = ${run.label}`;
    await db.admin`UPDATE merchant_events SET created_at = created_at - interval '400 days' WHERE session_id = ${old!.session_id} OR session_id IN (${runSessions})`;
    await db.admin`UPDATE merchant_visits SET last_at = last_at - interval '400 days' WHERE session_id IN (${runSessions})`;
    await runRetention(db.admin);
    const [lab] = await db.admin`SELECT count(*)::int AS n FROM merchant_events WHERE lab_label = ${run.label}`;
    const [labVisits] = await db.admin`SELECT count(*)::int AS n FROM merchant_visits WHERE lab_label = ${run.label}`;
    const [gone] = await db.admin`SELECT count(*)::int AS n FROM merchant_events WHERE session_id = ${old!.session_id}`;
    expect(lab!.n).toBeGreaterThan(0);
    expect(labVisits!.n).toBeGreaterThan(0);
    expect(gone!.n).toBe(0);
  });

  it("outcomes can be set on the order page: owners, developers and admins, never analysts or other merchants", async () => {
    const [a] = await db.admin`SELECT assessment_id FROM assessments WHERE order_id = 'ord_1'`;
    const id = a!.assessment_id as string;
    const set = (who: any, body: object) => dash(who, "POST", `/m/api/orders/${id}/outcome?mode=test`, body);
    expect((await set(A, { outcome: "legitimate", note: "Shipped, no complaint" })).statusCode).toBe(201);
    expect((await set(A, { outcome: "stolen" })).statusCode).toBe(400);
    expect((await set(A.analyst, { outcome: "fraud" })).statusCode).toBe(403);
    // Another merchant's order: not found, as if it didn't exist.
    await db.admin`INSERT INTO assessments (assessment_id, merchant_id, livemode, idempotency_key, request_hash, order_id, amount, currency, token_status, server_ms, response, decision)
                   VALUES ('as_OtherMerchantOrder01', ${B.id}, false, 'b1', 'h', 'b1', 100, 'EUR', 'missing', 1, '{}'::jsonb, 'allow')`;
    expect((await dash(A, "POST", "/m/api/orders/as_OtherMerchantOrder01/outcome?mode=test", { outcome: "fraud" })).statusCode).toBe(404);
    expect(await db.admin`SELECT 1 FROM feedback WHERE assessment_id = 'as_OtherMerchantOrder01'`).toHaveLength(0);
    expect((await dash(A, "POST", "/m/api/orders/as_nonenonenonenonenone/outcome?mode=test", { outcome: "fraud" })).statusCode).toBe(404);
    const admin = await internal("POST", `/internal/orders/${id}/outcome?mode=test`, { outcome: "chargeback", note: "Disputed by the cardholder" });
    expect(admin.statusCode).toBe(201);
    const merchantView = (await dash(A, "GET", `/m/api/orders/${id}?mode=test`)).json().feedback;
    expect(merchantView.map((f: any) => [f.outcome, f.source, f.actor])).toEqual(expect.arrayContaining([
      ["legitimate", "dashboard", "user:owner@alpha.test"], ["chargeback", "dashboard", "uHoney"],
    ]));
    const adminView = (await internal("GET", `/internal/orders/${id}?mode=test`)).json().feedback;
    expect(adminView.find((f: any) => f.outcome === "chargeback").actor).toBe("admin:tester");
    const audits = await db.admin`SELECT actor, action FROM merchant_audit WHERE action = 'order.outcome' AND merchant_id = ${A.id} ORDER BY audit_id`;
    expect(audits).toEqual([{ actor: "user:owner@alpha.test", action: "order.outcome" }, { actor: "admin:tester", action: "order.outcome" }]);
  });

  it("visit detail: full for admins, plain findings for merchants", async () => {
    const id = (await dash(A, "GET", "/m/api/visits")).json().visits.find((v: any) => v.page_count >= 3).visit_id;
    const admin = (await internal("GET", `/internal/visits/${id}?merchant_id=${A.id}`)).json();
    const mine = (await dash(A, "GET", `/m/api/visits/${id}`)).json();
    for (const d of [admin, mine]) {
      expect(d.id).toBe(id);
      expect(d.score.control.pages.length).toBeGreaterThan(0);
      expect(Array.isArray(d.score.checks)).toBe(true);
      expect(d.merchant.timeline.length).toBeGreaterThan(3);
      expect(d.merchant.assessments.length).toBeGreaterThan(0);
    }
    expect(admin.network.ip).toBe("127.0.0.1");
    expect(admin.requests.length).toBeGreaterThan(0);
    expect(mine.network.ip).toBeNull();
    expect(mine.requests).toEqual([]);
    expect(mine.lab).toBeNull();
    expect(mine.score.reasons.every((r: any) => [-1, 0, 1].includes(r.weight))).toBe(true);
    expect(mine.fingerprint === null || !("globalsDiff" in mine.fingerprint)).toBe(true);
    // B is suspended by now (401); either way it never gets A's visit.
    expect([401, 404]).toContain((await dash(B, "GET", `/m/api/visits/${id}`)).statusCode);
  });

  it("ML off (the default) changes nothing: no model in the API, nothing stored, no switches", async () => {
    const st = (await internal("GET", "/internal/ml")).json();
    expect(st.enabled).toBe(false);
    expect(st.versions).toEqual([]);
    expect((await internal("POST", "/internal/ml", { scoring: true, api: true, version: null })).statusCode).toBe(409);
    const a = (await server(A, "POST", "/v1/assess", { order: { id: "ord_ml_off", amount: 100, currency: "EUR" }, request: { ip: "203.0.113.7", user_agent: CHROME, headers: {} } })).json();
    expect(a.model).toBeUndefined();
    const [row] = await db.admin`SELECT features_at_pay, model_at_pay FROM assessments WHERE assessment_id = ${a.assessment_id}`;
    expect(row).toEqual({ features_at_pay: null, model_at_pay: null });
    const v = (await internal("GET", `/internal/visits?merchant_id=${A.id}`)).json().visits[0];
    expect("model_score" in v).toBe(false);
    expect(await runMlTick(db.admin)).toEqual({ visits: 0, assessments: 0 });
  });

  it("ML on: shadow scores visits and Pay, admins see it, merchants never do, the API only with its own switch", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "uh-models-"));
    const fixture = fileURLToPath(new URL("./fixtures/ml-bundle", import.meta.url));
    cpSync(fixture, dir, { recursive: true });
    const version = "m-20261130-00148ea6";
    configureMl(new MlRuntime(true, dir));
    try {
      const st = (await internal("GET", "/internal/ml")).json();
      expect(st.enabled).toBe(true);
      expect(st.versions.map((x: any) => x.version)).toEqual([version]);
      // Scoring on, API off.
      expect((await internal("POST", "/internal/ml", { scoring: true, api: false, version: "m-20990101-deadbeef" })).statusCode).toBe(400);
      const on = (await internal("POST", "/internal/ml", { scoring: true, api: false, version })).json();
      expect(on.active_version).toBe(version);
      const a = (await server(A, "POST", "/v1/assess", { order: { id: "ord_ml_shadow", amount: 100, currency: "EUR" }, request: { ip: "203.0.113.7", user_agent: CHROME, headers: {} } })).json();
      expect(a.model).toBeUndefined();
      const [row] = await db.admin`SELECT features_at_pay, feature_version, model_at_pay FROM assessments WHERE assessment_id = ${a.assessment_id}`;
      expect(row!.features_at_pay).toBeTruthy();
      expect(row!.feature_version).toBe("f1");
      expect(row!.model_at_pay.version).toBe(version);
      expect(row!.model_at_pay.p_automated).toBeGreaterThanOrEqual(0);
      // The visit backfill.
      await backfillFeatures(db.admin);
      const t = await runMlTick(db.admin);
      expect(t.visits).toBeGreaterThan(0);
      expect((await runMlTick(db.admin)).visits).toBe(0);    // nothing left to score
      const scored = (await internal("GET", `/internal/visits?merchant_id=${A.id}&model=scored`)).json().visits;
      expect(scored.length).toBeGreaterThan(0);
      expect(scored.every((v: any) => v.model_version === version && typeof v.model_score === "number")).toBe(true);
      const disagree = (await internal("GET", `/internal/visits?merchant_id=${A.id}&model=disagree`)).json().visits;
      expect(disagree.every((v: any) => (v.model_score >= 0.5) !== (v.probability >= 0.5))).toBe(true);
      const detail = (await internal("GET", `/internal/visits/${scored[0].visit_id}?merchant_id=${A.id}`)).json();
      expect(detail.model.version).toBe(version);
      expect(Array.isArray(detail.model.reasons)).toBe(true);
      // Merchants: no model anywhere.
      const mine = (await dash(A, "GET", "/m/api/visits")).json().visits;
      expect(mine.some((v: any) => "model_score" in v || "model_version" in v)).toBe(false);
      const mineDetail = (await dash(A, "GET", `/m/api/visits/${scored[0].visit_id}`)).json();
      expect(mineDetail.model ?? null).toBeNull();
      // The decision is the rules' alone: same request, same decision, with or without the model.
      // API on: the response carries the model and stays contract-valid.
      await internal("POST", "/internal/ml", { scoring: true, api: true, version });
      const b = (await server(A, "POST", "/v1/assess", { order: { id: "ord_ml_api", amount: 100, currency: "EUR" }, request: { ip: "203.0.113.7", user_agent: CHROME, headers: {} } })).json();
      expect(matches("Assessment", b)).toBe(true);
      expect(b.model).toMatchObject({ version, status: "shadow" });
      expect(b.decision).toBe(a.decision);
      // The API switch alone does nothing.
      const apiOnly = (await internal("POST", "/internal/ml", { scoring: false, api: true, version })).json();
      expect(apiOnly.settings).toMatchObject({ scoring: false, api: false });
      const c = (await server(A, "POST", "/v1/assess", { order: { id: "ord_ml_api_only", amount: 100, currency: "EUR" }, request: { ip: "203.0.113.7", user_agent: CHROME, headers: {} } })).json();
      expect(c.model).toBeUndefined();
      // Backtest: earlier orders (assessed before ML) get their features as of Pay, then a model score.
      await internal("POST", "/internal/ml", { scoring: true, api: false, version });
      const [before] = await db.admin`SELECT count(*)::int AS n FROM assessments WHERE features_at_pay IS NULL AND session_id IS NOT NULL`;
      expect(before!.n).toBeGreaterThan(0);
      const bf = await backfillPayFeatures(db.admin);
      expect(bf.updated).toBeGreaterThan(bf.unmatched);                  // a few test orders have no Pay event to cut at (reported, skipped)
      expect((await backfillPayFeatures(db.admin)).updated).toBe(0);      // idempotent
      const [old] = await db.admin`SELECT assessment_id, response FROM assessments WHERE assessment_id = ${A.assessment}`;
      await runMlTick(db.admin);
      const orders = (await internal("GET", `/internal/orders?merchant_id=${A.id}&model=scored`)).json().orders;
      expect(orders.some((o: any) => o.assessment_id === A.assessment && typeof o.model_score === "number")).toBe(true);
      const od = (await internal("GET", `/internal/orders/${A.assessment}?merchant_id=${A.id}`)).json();
      expect(od.model_at_pay.version).toBe(version);
      expect(od.response).toEqual(old!.response);                          // the backtest never touches the decision
      const myOrders = (await dash(A, "GET", "/m/api/orders")).json().orders;
      expect(myOrders.some((o: any) => "model_score" in o)).toBe(false);
      expect("model_at_pay" in (await dash(A, "GET", `/m/api/orders/${A.assessment}`)).json()).toBe(false);
      // A bundle that doesn't reproduce its parity cases is refused.
      const bad = path.join(dir, "m-20261130-0badbad0");
      cpSync(path.join(dir, version), bad, { recursive: true });
      const meta = JSON.parse((await import("node:fs")).readFileSync(path.join(bad, "model.json"), "utf8"));
      writeFileSync(path.join(bad, "model.json"), JSON.stringify({ ...meta, version: "m-20261130-0badbad0", features: [...meta.features].reverse() }));
      const refused = await internal("POST", "/internal/ml", { scoring: true, api: false, version: "m-20261130-0badbad0" });
      expect(refused.statusCode).toBe(400);
      expect(refused.json().error.code).toBe("model_not_loadable");
    } finally {
      await db.admin`UPDATE ml_settings SET scoring = false, api = false, version = NULL`;
      configureMl(new MlRuntime(false, "/models"));
    }
  });

  it("serves the tag", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/tag.js" });
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toContain("javascript");
    expect((await app.inject({ method: "GET", url: "/v1/tag.js", headers: { "if-none-match": r.headers.etag as string } })).statusCode).toBe(304);
  });
});
