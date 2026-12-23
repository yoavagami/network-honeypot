import { ApiError, request, type AgentBucket, type AgentVisitDetail } from "./api.js";

/**
 * Two clients for the merchant platform:
 *  - adminMerchants: the honeypot admin's view (admin-api /api/merchants, /api/merchant-data) —
 *    every merchant, filterable by one.
 *  - merchant: the merchant portal (/m/*), signed in as a merchant user against merchant-api's
 *    /m/api. Only ever that merchant's data.
 */
declare global {
  interface Window { __ADMIN_API_URL__?: string; __MERCHANT_API_URL__?: string }
}

const qs = (p: Record<string, string | number | boolean | undefined | null>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
  const s = q.toString();
  return s ? `?${s}` : "";
};

export type Mode = "test" | "live";

export interface MerchantRow {
  merchant_id: string; status: string; company: string; website: string; contact_email: string; platform: string; monthly_checkouts: string | null;
  created_at: string; reviewed_at: string | null; reviewed_by: string | null; users: number; verified_domains: number; visits_7d: number; assessments_7d: number; last_event_at: string | null;
}
export interface VisitRow {
  visit_id: string; merchant_id: string; company: string; first_at: string; last_at: string; settled: boolean; probability: number; bucket: AgentBucket; type: string;
  checks_failed: number; checks_compared: number; lab_label?: string | null; lab_verified?: boolean; test_run?: string | null;
  agent: string | null; proven: boolean; driver: string; handover: { page: string | null; at: string | null } | null; page_count: number;
  reached_checkout: boolean; reached_pay: boolean; network: { asn: string | null; organization: string | null; country: string | null } | null;
  user_agent: string | null; paths: string[] | null; assessments: number; livemode?: boolean;
  /** Shadow ML model (only when ML is on for this server). */
  model_version?: string | null; model_score?: number | null; model_agent?: string | null; model_location?: string | null; model_p_non_browser?: number | null;
}

/** Shadow ML model (docs/ML.md). */
export interface MlReason { feature: string; value: number | null; contribution: number }
export interface MlVisit { version: string; score: number | null; pNonBrowser: number | null; agent: string | null; location: string | null; reasons: MlReason[]; scoredAt: string | null }
export interface MlStatus {
  enabled: boolean;
  settings: { scoring: boolean; api: boolean; version: string | null; updated_at: string | null; updated_by: string | null };
  active_version: string | null; load_error: string | null; feature_version: string; models_dir: string;
  training: MlTraining | null;
  versions: Array<{ version: string; status: string; feature_version: string; created_at: string | null; heads: string[] }>;
}
export interface MlTraining {
  snapshot: string | null; visits: number | null; runs: number | null; groups: number | null; human_visits: number; automated_visits: number;
  validation: { method: string; folds: number | null; roc_auc: number | null; live_roc_auc: number | null };
  requirements: Array<{ what: string; have: number; need: number; ok: boolean }>;
  other_gaps: string[];
  enough: boolean;
}
export const mlApi = {
  status: () => request<MlStatus>("/api/ml"),
  save: (b: { scoring: boolean; api: boolean; version: string | null }) => request<MlStatus>("/api/ml", { method: "POST", body: JSON.stringify(b) }),
};
export interface OrderRow {
  assessment_id: string; merchant_id: string; company: string; order_id: string; amount: number; currency: string; visit_id: string | null; final: boolean;
  token_status: string; created_at: string; driver: string; decision: string | null; score: number; agent: { id: string; operator: string | null; verified: boolean } | null; outcome: string | null;
  /** The test run this order came from (merchants: only runs they created). */
  test_run?: string | null;
  /** Shadow ML model's score as of Pay (only when ML is on for this server). */
  model_score?: number | null; model_agent?: string | null; model_location?: string | null; model_version?: string | null;
}
export interface Overview {
  days: number;
  totals: { visits: number; agent_visits: number; verified_agent_visits: number; checkouts: number; agent_checkouts: number; agent_share: number };
  drivers: Array<{ driver: string; visits: number }>;
  agents: Array<{ agent: string; verified: boolean; visits: number }>;
  funnel: Array<{ driver: string; visits: number; reached_checkout: number; reached_pay: number; assessed: number }>;
  daily: Array<{ day: string; visits: number; agent_visits: number }>;
  orders: { assessed: number; confirm: number; block: number };
}
export interface OrderDetail {
  assessment_id: string; merchant_id: string; company: string; visit_id: string | null; token_status: string; header_count: number; server_ms: number; final: boolean; created_at: string;
  test_run?: string | null;
  model_at_pay?: { version: string; p_automated?: number; p_non_browser?: number; agent?: string; agent_p?: number; location?: string; location_p?: number; reasons?: MlReason[] } | null;
  response: Record<string, any>; feedback: Array<{ outcome: string; note: string | null; source: "api" | "dashboard" | "lab"; actor: string | null; created_at: string }>;
}
/** A merchant test run (merchant-api labRuns.ts) with what was seen. */
export interface TestRun {
  label: string; merchant_id: string; company: string; kind: "agent" | "human"; agent: string | null; agent_mode: string | null; start_url: string;
  scenario: string | null; notes: string | null; created_by_kind: "merchant" | "uhoney"; created_by: string; created_at: string; expires_at: string;
  closed_at: string | null; status: "open" | "expired" | "closed"; link: string | null;
  visits: number; last_seen: string | null; detected_agents: string[]; drivers: string[]; buckets: string[]; proven: number; max_probability: number | null;
  orders: number; decisions: string[]; outcomes: string[]; amount: number | null; coverage: number | null;
  /** What the runner (the Manager's purchase matrix) reported happened; null until it reports. */
  result_agent_location?: string | null; result_outcome?: string | null; result_verdict?: string | null;
  result_interventions?: number | null; result_order_id?: string | null; result_reported_at?: string | null;
  /** Admin view only: honeypot runs (uhoney.shop) shown next to merchant runs. */
  site?: "honeypot" | "merchant";
}
/** A run's reported result. Merchants get what happened; prompt, transcript and run log are admin-only. */
export interface TestRunResult {
  reported_at: string; agent_location: string | null; browser: string | null; flow: string | null; outcome: string | null;
  interventions: number | null; verdict: string | null; order_id: string | null; amount_cents: number | null;
  reported_by?: string; payment_ref?: string | null; prompt?: string | null; transcript?: string | null; run_log?: string | null; details?: Record<string, unknown> | null;
}
export interface TestRunDetail { run: TestRun; result: TestRunResult | null; visits: VisitRow[] }
export interface TestRunsList { enabled: boolean; can_create?: boolean; agents: string[]; runs: TestRun[]; next_before?: string | null }
export interface TestRunInput { kind: "agent" | "human"; agent?: string; agent_mode?: string; start_url: string; scenario?: string; notes?: string; ttl_days?: number }

export interface StatusCheck { id: string; status: "pass" | "fail" | "pending" | "not_applicable"; detail: string; checked_at: string }
export interface IntegrationStatus { merchant_id: string; livemode: boolean; all_passed: boolean; checks: StatusCheck[]; recent_events: Array<{ type: string; at: string; origin: string | null }> }

export interface PageHits {
  days: number;
  by_page: Array<{ path: string; hits: number; visitors: number; last_at: string }>;
  by_country: Array<{ country: string; hits: number }>;
  agents: Array<{ agent: string; hits: number; last_at: string }>;
  hits: Array<{ created_at: string; path: string; status: number; ip: string | null; country: string | null; network: string | null; user_agent: string | null; referrer: string | null; agent: string | null }>;
}

export interface SiteAlert {
  id: string; created_at: string; kind: "agent_file" | "developer_guide" | "access_request"; path: string; ip: string | null; country: string | null;
  network: string | null; user_agent: string | null; agent: string | null; company: string | null; delivered_at: string | null; delivery_error: string | null;
}

export const adminMerchants = {
  siteAlerts: () => request<{ alerts: SiteAlert[]; push_configured: boolean }>(`/api/merchant-site/alerts`),
  siteAlertCount: (since?: string) => request<{ new_count: number; last_at: string | null }>(`/api/merchant-site/alerts/count${qs({ since })}`),
  pageHits: (p: { days?: number; path?: string }) => request<PageHits>(`/api/merchant-site/hits${qs(p)}`),
  list: (status?: string) => request<{ merchants: MerchantRow[] }>(`/api/merchants${qs({ status })}`),
  get: (id: string) => request<Record<string, any>>(`/api/merchants/${id}`),
  approve: (id: string) => request<{ merchant_id: string; invite_url: string; invite_email: string }>(`/api/merchants/${id}/approve`, { method: "POST", body: "{}" }),
  decline: (id: string) => request<{ ok: true }>(`/api/merchants/${id}/decline`, { method: "POST", body: "{}" }),
  setStatus: (id: string, status: "approved" | "suspended") => request<{ ok: true }>(`/api/merchants/${id}/status`, { method: "POST", body: JSON.stringify({ status }) }),
  invite: (id: string, email?: string, role = "owner") => request<{ invite_url: string; invite_email: string }>(`/api/merchants/${id}/invite`, { method: "POST", body: JSON.stringify({ email: email || undefined, role }) }),
  overview: (p: { merchant_id?: string; mode: Mode; days?: number; lab?: string; run?: string }) => request<Overview>(`/api/merchant-data/overview${qs(p)}`),
  visits: (p: { merchant_id?: string; mode: Mode; driver?: string; agents?: string; bucket?: string; lab?: string; run?: string; model?: string; model_agent?: string; before?: string; limit?: number }) => request<{ visits: VisitRow[] }>(`/api/merchant-data/visits${qs(p)}`),
  visit: (id: string, mode: Mode) => request<AgentVisitDetail>(`/api/merchant-data/visits/${id}${qs({ mode })}`),
  orders: (p: { merchant_id?: string; mode: Mode; decision?: string; lab?: string; run?: string; model?: string; model_agent?: string }) => request<{ orders: OrderRow[] }>(`/api/merchant-data/orders${qs(p)}`),
  order: (id: string, mode: Mode) => request<OrderDetail>(`/api/merchant-data/orders/${id}${qs({ mode })}`),
  setOutcome: (id: string, mode: Mode, outcome: string, note?: string) => request<{ ok: true }>(`/api/merchant-data/orders/${id}/outcome${qs({ mode })}`, { method: "POST", body: JSON.stringify({ outcome, note: note || undefined }) }),
  testRun: (label: string) => request<TestRunDetail>(`/api/merchant-data/lab-runs/${encodeURIComponent(label)}`),
  testRuns: (merchant_id?: string, before?: string) => request<TestRunsList>(`/api/merchant-data/lab-runs${qs({ merchant_id, before, limit: 25 })}`),
  createTestRun: (merchantId: string, input: TestRunInput) => request<{ run: TestRun; link: string }>(`/api/merchants/${merchantId}/lab-runs`, { method: "POST", body: JSON.stringify(input) }),
  closeTestRun: (label: string) => request<{ run: TestRun }>(`/api/merchant-lab-runs/${encodeURIComponent(label)}/close`, { method: "POST", body: "{}" }),
};

// ------------------------------------------------------------------ merchant portal client

const runtimeAdmin = typeof window !== "undefined" ? window.__ADMIN_API_URL__ : undefined;
const runtimeMerchant = typeof window !== "undefined" ? window.__MERCHANT_API_URL__ : undefined;
/** Same origin in production (admin-web's nginx proxies /m/api); merchant-api's port in local dev. */
const MBASE = runtimeMerchant !== undefined ? runtimeMerchant : runtimeAdmin === "" ? "" : "http://localhost:8095";

function readCookie(name: string): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]!) : null;
}

async function mreq<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  if (method !== "GET") {
    const csrf = readCookie("uh_mcsrf");
    if (csrf) headers.set("X-CSRF-Token", csrf);
  }
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const res = await fetch(`${MBASE}${path}`, { ...init, method, headers, credentials: "include" });
  if (!res.ok) {
    let code = "unknown_error";
    let message = res.statusText;
    try {
      const body = await res.json();
      code = body.error?.code ?? code;
      message = body.error?.message ?? message;
    } catch { /* not JSON */ }
    throw new ApiError(res.status, code, message);
  }
  return res.json() as Promise<T>;
}

export interface MerchantMe { user: { email: string; name: string; role: "owner" | "developer" | "analyst" }; merchant: { id: string; company: string }; csrf: string; live_available: boolean }
export interface KeyRow { key_id: string; kind: "public" | "secret"; livemode: boolean; public_value: string | null; display: string; created_at: string; created_by: string; last_used_at: string | null; revoked_at: string | null }
export interface DomainRow { domain_id: string; host: string; verification_token: string; verified_at: string | null; verified_method: string | null; last_checked_at: string | null; txt_record: string; meta_tag: string }
export type Decision = "allow" | "confirm" | "block";
export type PolicyCategory = "spoofed_agent" | "verified_agent" | "unverified_agent" | "agent_then_human" | "uncertain";
export type Policy = Record<PolicyCategory, Decision>;

export const merchant = {
  login: (email: string, password: string) => mreq<{ ok: true }>("/m/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  logout: () => mreq<{ ok: true }>("/m/api/auth/logout", { method: "POST", body: "{}" }),
  me: () => mreq<MerchantMe>("/m/api/auth/me"),
  invite: (token: string) => mreq<{ company: string; email: string; role: string; expires_at: string }>(`/m/api/invites/${encodeURIComponent(token)}`),
  acceptInvite: (token: string, name: string, password: string) => mreq<{ ok: true }>(`/m/api/invites/${encodeURIComponent(token)}/accept`, { method: "POST", body: JSON.stringify({ name, password, accept_terms: true }) }),
  overview: (mode: Mode, days = 7) => mreq<Overview>(`/m/api/overview${qs({ mode, days })}`),
  visits: (p: { mode: Mode; driver?: string; agents?: string; bucket?: string; lab?: string; run?: string; before?: string; limit?: number }) => mreq<{ visits: VisitRow[] }>(`/m/api/visits${qs(p)}`),
  testRun: (label: string) => mreq<TestRunDetail>(`/m/api/lab-runs/${encodeURIComponent(label)}`),
  testRuns: (before?: string) => mreq<TestRunsList>(`/m/api/lab-runs${qs({ before, limit: 25 })}`),
  createTestRun: (input: TestRunInput) => mreq<{ run: TestRun; link: string }>("/m/api/lab-runs", { method: "POST", body: JSON.stringify(input) }),
  closeTestRun: (label: string) => mreq<{ run: TestRun }>(`/m/api/lab-runs/${encodeURIComponent(label)}/close`, { method: "POST", body: "{}" }),
  visit: (id: string, mode: Mode) => mreq<AgentVisitDetail>(`/m/api/visits/${id}${qs({ mode })}`),
  orders: (p: { mode: Mode; decision?: string; lab?: string }) => mreq<{ orders: OrderRow[] }>(`/m/api/orders${qs(p)}`),
  order: (id: string, mode: Mode) => mreq<OrderDetail>(`/m/api/orders/${id}${qs({ mode })}`),
  setOutcome: (id: string, mode: Mode, outcome: string, note?: string) => mreq<{ ok: true }>(`/m/api/orders/${id}/outcome${qs({ mode })}`, { method: "POST", body: JSON.stringify({ outcome, note: note || undefined }) }),
  live: (mode: Mode) => mreq<{ visits: VisitRow[]; pay_events: Array<{ session_id: string; name: string | null; path: string | null; created_at: string; visit_id: string | null }>; at: string }>(`/m/api/live${qs({ mode })}`),
  integration: (mode: Mode) => mreq<IntegrationStatus>(`/m/api/integration${qs({ mode })}`),
  keys: () => mreq<{ keys: KeyRow[]; tag_base_url: string; api_url: string; merchant_id: string }>("/m/api/keys"),
  createKey: (kind: "public" | "secret", mode: Mode) => mreq<{ key_id: string; value: string; shown_once: boolean }>("/m/api/keys", { method: "POST", body: JSON.stringify({ kind, mode }) }),
  revokeKey: (id: string) => mreq<{ ok: true }>(`/m/api/keys/${id}/revoke`, { method: "POST", body: "{}" }),
  domains: () => mreq<{ domains: DomainRow[] }>("/m/api/domains"),
  addDomain: (host: string) => mreq<DomainRow>("/m/api/domains", { method: "POST", body: JSON.stringify({ host }) }),
  verifyDomain: (id: string) => mreq<{ verified: boolean; method?: string | null; error?: string }>(`/m/api/domains/${id}/verify`, { method: "POST", body: "{}" }),
  removeDomain: (id: string) => mreq<{ ok: true }>(`/m/api/domains/${id}`, { method: "DELETE" }),
  team: () => mreq<{ users: Array<{ user_id: string; email: string; name: string; role: string; disabled: boolean; last_login_at: string | null }>; invites: Array<{ email: string; role: string; expires_at: string }> }>("/m/api/team"),
  inviteUser: (email: string, role: string) => mreq<{ invite_url: string }>("/m/api/team/invites", { method: "POST", body: JSON.stringify({ email, role }) }),
  updateUser: (id: string, change: { role?: string; disabled?: boolean }) => mreq<{ ok: true }>(`/m/api/team/${id}`, { method: "PATCH", body: JSON.stringify(change) }),
  webhooks: (mode: Mode) => mreq<{ endpoints: Array<{ endpoint_id: string; url: string; secret_display: string; events: string[]; created_at: string }>; deliveries: Array<{ event_id: string; type: string; status: string; attempts: number; last_status: number | null; last_error: string | null; is_test: boolean; created_at: string }> }>(`/m/api/webhooks${qs({ mode })}`),
  addWebhook: (url: string, mode: Mode) => mreq<{ endpoint_id: string; secret: string }>("/m/api/webhooks", { method: "POST", body: JSON.stringify({ url, mode }) }),
  removeWebhook: (id: string) => mreq<{ ok: true }>(`/m/api/webhooks/${id}`, { method: "DELETE" }),
  testWebhook: (id: string) => mreq<{ event_id: string }>(`/m/api/webhooks/${id}/test`, { method: "POST", body: "{}" }),
  policy: () => mreq<{ policy: Policy; default: Policy }>("/m/api/policy"),
  savePolicy: (p: Policy) => mreq<{ policy: Policy }>("/m/api/policy", { method: "PUT", body: JSON.stringify(p) }),
};

/** Shared with the readiness pages (src/readiness/api.ts). */
export { mreq, MBASE };
