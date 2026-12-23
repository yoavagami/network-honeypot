import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { imageSize, parseScanResult, type ScanResult } from "@honeypot/readiness-core";

/**
 * Runner side of the protocol (docs/agent-readiness/product-discovery.md §0.6): open a run, upload the
 * evidence the result references (downsized to the server's evidence setting), submit the result.
 */
export interface RunnerClient {
  baseUrl: string;
  token: string;
  fetch?: typeof fetch;
}

export interface EvidencePolicy { storage?: string; enabled: boolean; resolution: string; max_width: number; quality: number; failures_only: boolean; max_bytes: number; max_images: number }

async function call<T>(c: RunnerClient, method: string, p: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const f = c.fetch ?? fetch;
  const isBytes = body instanceof Uint8Array || typeof body === "string";
  const res = await f(`${c.baseUrl.replace(/\/+$/, "")}/internal/readiness/runner/${p}`, {
    method,
    headers: { authorization: `Bearer ${c.token}`, ...(body !== undefined && !isBytes ? { "content-type": "application/json" } : {}), ...headers },
    body: body === undefined ? undefined : isBytes ? (body as any) : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) throw new Error(`${method} ${p}: ${res.status} ${json?.error?.message ?? text.slice(0, 200)}`);
  return json as T;
}

export const ping = (c: RunnerClient) => call<{ ok: boolean; token: string; evidence: EvidencePolicy; agents: any[] }>(c, "GET", "ping");
export const queuedRequests = (c: RunnerClient) => call<{ requests: any[] }>(c, "GET", "requests");

const CONTENT_TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".txt": "text/plain", ".html": "text/plain", ".md": "text/plain" };

/** Evidence keys worth uploading under failures_only: anything referenced by a failed/partial finding or an unfinished journey. */
export function failureEvidenceKeys(r: ScanResult): Set<string> {
  const keys = new Set<string>();
  for (const f of r.findings) if (f.result === "fail" || f.result === "partial") f.evidence.forEach((k) => keys.add(k));
  for (const j of r.journeys) if (j.outcome !== "completed_purchase" && j.outcome !== "reached_checkout") j.evidence.forEach((k) => keys.add(k));
  return keys;
}

/** Downsizes an image to the policy (macOS `sips`), re-encoding as JPEG. Returns the bytes to upload. */
export function fitImage(file: string, policy: EvidencePolicy): { bytes: Buffer; contentType: string } {
  const original = readFileSync(file);
  const info = imageSize(original);
  if (!info) throw new Error(`${path.basename(file)} is not a JPEG, PNG or WebP image`);
  if (info.width <= policy.max_width && original.length <= policy.max_bytes) return { bytes: original, contentType: info.type };
  const dir = mkdtempSync(path.join(tmpdir(), "readiness-"));
  try {
    const out = path.join(dir, "out.jpg");
    const width = Math.min(info.width, policy.max_width);
    execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", String(policy.quality), "--resampleWidth", String(width), file, "--out", out], { stdio: "ignore" });
    const bytes = readFileSync(out);
    if (bytes.length > policy.max_bytes) throw new Error(`${path.basename(file)} is still ${bytes.length} bytes after resizing (cap ${policy.max_bytes})`);
    return { bytes, contentType: "image/jpeg" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export interface PushOptions {
  evidenceDir?: string;
  requestId?: string;
  operator?: string;
  log?: (m: string) => void;
}

export async function pushResult(c: RunnerClient, input: unknown, opts: PushOptions = {}) {
  const log = opts.log ?? (() => {});
  const parsed = parseScanResult(input);
  if (!parsed.success) throw new Error(`Not a valid ScanResult v1: ${JSON.stringify(parsed.error.flatten()).slice(0, 500)}`);
  let result = parsed.data;

  const opened = await call<{ run_id: string; merchant_visible: boolean; evidence: EvidencePolicy }>(c, "POST", "runs", {
    site: result.site, agent_id: result.agent.id, depth: result.depth, operator: opts.operator ?? result.runner.operator,
    runner_kind: result.runner.kind, request_id: opts.requestId ?? null,
  });
  const runId = opened.run_id;
  const policy = opened.evidence;
  log(`run ${runId} opened for ${result.site} (${opened.merchant_visible ? "visible to the merchant" : "admin only"}); evidence: ${policy.enabled ? `${policy.resolution}, ≤${policy.max_width}px${policy.failures_only ? ", failures only" : ""}` : policy.storage === "none" ? "screenshots off (no S3 bucket on the server)" : "screenshots off"}`);

  try {
    const referenced = new Set([...result.findings.flatMap((f) => f.evidence), ...result.journeys.flatMap((j) => j.evidence)]);
    const files = opts.evidenceDir && existsSync(opts.evidenceDir) ? readdirSync(opts.evidenceDir) : [];
    const wanted = policy.failures_only ? failureEvidenceKeys(result) : referenced;
    const uploaded = new Set<string>();
    let images = 0;
    for (const key of referenced) {
      const file = files.find((f) => path.parse(f).name === key && CONTENT_TYPES[path.extname(f).toLowerCase()]);
      if (!file || !wanted.has(key)) continue;
      const full = path.join(opts.evidenceDir!, file);
      const type = CONTENT_TYPES[path.extname(file).toLowerCase()]!;
      if (type === "text/plain") {
        await call(c, "PUT", `runs/${runId}/evidence/${encodeURIComponent(key)}`, readFileSync(full, "utf8"), { "content-type": "text/plain" });
      } else {
        if (!policy.enabled || images >= policy.max_images) continue;
        const { bytes, contentType } = fitImage(full, policy);
        await call(c, "PUT", `runs/${runId}/evidence/${encodeURIComponent(key)}`, new Uint8Array(bytes), { "content-type": contentType });
        images++;
      }
      uploaded.add(key);
    }
    // Drop references to evidence that wasn't uploaded (switched off, failures only, or no file).
    const keep = (keys: string[]) => keys.filter((k) => uploaded.has(k));
    result = {
      ...result,
      findings: result.findings.map((f) => ({ ...f, evidence: keep(f.evidence) })),
      journeys: result.journeys.map((j) => ({ ...j, evidence: keep(j.evidence) })),
    };
    log(`evidence uploaded: ${uploaded.size} (${images} images)`);
    const done = await call<{ run_id: string; score: any; merchant_visible: boolean }>(c, "PUT", `runs/${runId}/result`, result);
    log(`completed: overall ${done.score.overall ?? "–"}, web door L${done.score.web_level ?? "?"}, protocol ${done.score.protocol_level}`);
    return done;
  } catch (e) {
    await call(c, "POST", `runs/${runId}/fail`, { error: e instanceof Error ? e.message.slice(0, 900) : String(e) }).catch(() => {});
    throw e;
  }
}
