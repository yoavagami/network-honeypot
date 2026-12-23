import { API_BASE, request } from "../api.js";
import { MBASE, mreq } from "../merchantApi.js";

/** Agent Readiness (docs/agent-readiness/product-discovery.md §0): admin and merchant clients. */

export type Severity = "info" | "minor" | "major" | "critical";
export type Result = "pass" | "partial" | "fail" | "not_applicable" | "not_tested";
export interface Finding {
  check_id: string; category: string; severity: Severity; result: Result; door?: string | null; url?: string | null;
  test_performed?: string | null; expected?: string | null; actual?: string | null; impact?: string | null; recommendation?: string | null;
  confidence: number; conversion_lever?: string | null; evidence: string[];
}
export interface Journey { key?: string | null; task: string; outcome: string; door?: string | null; steps?: number | null; stop_reason?: string | null; blockers: string[]; evidence: string[] }
export interface ScoreItem { source: "finding" | "journey"; ref: number | string; label: string; result: "pass" | "partial" | "fail"; weight: number; value: number }
export interface CategoryScore {
  id: string; name: string; score: number | null; coverage: number; weight: number; findings: number; failed: number; critical: number;
  items?: ScoreItem[]; uncapped?: number | null; points_available?: number;
}
export interface CategoryGuide { id: string; name: string; label: string; question: string; what: string; why: string; stage: string; weight: number }
export interface Rubric { version: string; family: string; categories: CategoryGuide[]; caps: Record<string, number>; levels: string[] }
export interface Score {
  rubric_version: string; family: string; overall: number | null; web_level: number | null; protocol_level: string;
  categories: CategoryScore[]; coverage: number; confidence: "high" | "medium" | "low"; caps: string[]; blockers: string[];
  counts: { findings: number; failed: number; critical: number; journeys: number };
  gains?: Array<{ finding: number; check_id: string; category: string; gain: number }>;
}
export interface RunRow {
  run_id: string; host: string; merchant_id: string | null; status: "open" | "completed" | "failed"; agent_id: string; runner_kind: string; operator?: string;
  depth: string; archetype: string | null; beta: boolean; rubric_version: string | null; overall: number | null; web_level: number | null; protocol_level: string | null;
  confidence: string | null; coverage: number | null; created_at: string; completed_at: string | null; error: string | null; findings: number; critical: number | null; summary: string | null; runs?: number;
}
export interface EvidenceRow { evidence_id: string; key: string; kind: "image" | "text"; content_type: string; bytes: number; width: number | null; height: number | null; created_at: string }
export interface RunDetail {
  run: RunRow & { score: Score | null; result: { site: string; summary?: string | null; static?: Record<string, unknown>; journeys: Journey[]; findings: Finding[]; agent: { id: string; model?: string | null }; finished_at?: string | null } | null };
  evidence: EvidenceRow[];
  rubric?: Rubric;
}
export interface EvidenceSettings { enabled: boolean; resolution: "low" | "standard" | "high"; failures_only: boolean; updated_at: string | null; updated_by: string | null }
export interface ResolutionInfo { max_width: number; quality: number; max_bytes?: number }
export interface Agent { agent_id: string; name: string; kind: string; mode: string; execution: string; status: string; note: string | null }
export interface Plan { plan_id: string; name: string; limits: Record<string, unknown>; is_default: boolean }
export interface RunnerToken { token_id: string; name: string; display: string; created_by: string; created_at: string; last_used_at: string | null; revoked_at: string | null }
export interface ScanRequest { request_id: string; host: string; merchant_id?: string | null; agent_id: string; depth: string; note?: string | null; requested_by?: string; status: string; run_id: string | null; created_at: string }

export interface StorageTotals { images: number; bytes: number }
export interface StorageSummary { total: StorageTotals; sites: Array<{ host: string; images: number; bytes: number; runs: number }>; store: string }
export interface DeleteResult { deleted: number; bytes_freed: number; failed: number }
export type DeleteScope = { evidence_ids: string[] } | { run_id: string } | { host: string } | { all: true; confirm?: string };
/** Must match DELETE_ALL_PHRASE in packages/readiness-server. */
export const DELETE_ALL_PHRASE = "DELETE ALL SCREENSHOTS";

const json = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });
const q = (p: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(p).filter((e): e is [string, string] => Boolean(e[1])));
  return s.size ? `?${s}` : "";
};

export const readinessAdmin = {
  sites: () => request<{ sites: RunRow[] }>("/api/readiness/sites"),
  runs: (p: { host?: string; merchant_id?: string } = {}) => request<{ runs: RunRow[] }>(`/api/readiness/runs${q(p)}`),
  run: (id: string) => request<RunDetail>(`/api/readiness/runs/${id}`),
  evidenceUrl: (id: string) => `${API_BASE}/api/readiness/evidence/${id}`,
  settings: () => request<{ settings: EvidenceSettings; resolutions: Record<string, ResolutionInfo>; store: string }>("/api/readiness/settings"),
  saveSettings: (s: Pick<EvidenceSettings, "enabled" | "resolution" | "failures_only">) => request<{ settings: EvidenceSettings; resolutions: Record<string, ResolutionInfo>; store: string }>("/api/readiness/settings", json(s)),
  agents: () => request<{ agents: Agent[]; plans: Plan[] }>("/api/readiness/agents"),
  storage: () => request<StorageSummary>("/api/readiness/storage"),
  deleteEvidence: (scope: DeleteScope) => request<DeleteResult>("/api/readiness/evidence/delete", json(scope)),
  tokens: () => request<{ tokens: RunnerToken[] }>("/api/readiness/runner-tokens"),
  createToken: (name: string) => request<{ token: RunnerToken; value: string }>("/api/readiness/runner-tokens", json({ name })),
  revokeToken: (id: string) => request<{ ok: true }>(`/api/readiness/runner-tokens/${id}/revoke`, json({})),
  requests: () => request<{ requests: ScanRequest[] }>("/api/readiness/requests"),
  createRequest: (host: string, note?: string) => request<{ request: ScanRequest }>("/api/readiness/requests", json({ host, note })),
  cancelRequest: (id: string) => request<{ ok: true }>(`/api/readiness/requests/${id}/cancel`, json({})),
};

export interface MerchantOverview {
  verified_hosts: string[];
  sites: RunRow[];
  requests: ScanRequest[];
  plan: { plan_id: string; name: string; limits: Record<string, unknown>; used_this_month: number } | null;
  storage: StorageTotals;
}

export const readinessMerchant = {
  overview: () => mreq<MerchantOverview>("/m/api/readiness/overview"),
  runs: () => mreq<{ runs: RunRow[] }>("/m/api/readiness/runs"),
  run: (id: string) => mreq<RunDetail>(`/m/api/readiness/runs/${id}`),
  evidenceUrl: (id: string) => `${MBASE}/m/api/readiness/evidence/${id}`,
  request: (host: string, note?: string) => mreq<{ request: ScanRequest }>("/m/api/readiness/requests", json({ host, note })),
  deleteEvidence: (scope: Exclude<DeleteScope, { host: string }>) => mreq<DeleteResult>("/m/api/readiness/evidence/delete", json(scope)),
};
