import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { JOURNEY_OUTCOMES, RUBRIC_VERSION, SCAN_RESULT_SCHEMA, parseScanResult, type ScanResult } from "@honeypot/readiness-core";

/**
 * One-off: converts the 2026-12-23 field tests (docs/agent-readiness/runs/2026-12-23-field-tests.json,
 * rubric 0.1-draft) into ScanResult v1 files for the backfill. Marked beta; the server rescores them.
 *
 *   tsx src/convertFieldTests.ts <field-tests.json> <out-dir>
 */

const OUTCOME_ALIASES: Record<string, string> = {};

export function outcomeOf(raw: string): ScanResult["journeys"][number]["outcome"] {
  const head = raw.split(/[\s(]/)[0]!.trim();
  const v = OUTCOME_ALIASES[head] ?? head;
  if ((JOURNEY_OUTCOMES as readonly string[]).includes(v)) return v as ScanResult["journeys"][number]["outcome"];
  throw new Error(`Unknown outcome "${raw}"`);
}

export function convert(old: any): ScanResult {
  const date = String(old.scanned_at ?? "2026-12-23");
  const journey = old.journey ?? {};
  const outcome = outcomeOf(String(journey.outcome ?? "not_run"));
  const blockers = (journey.blockers ?? []).map((b: string) => String(b).toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_|_$/g, "").slice(0, 60)).filter(Boolean);
  const candidate = {
    schema: SCAN_RESULT_SCHEMA,
    site: String(old.site).toLowerCase(),
    archetype: String(old.archetype ?? "commerce").slice(0, 80),
    depth: "standard",
    agent: { id: "claude-in-chrome", model: "claude-opus-5-5" },
    runner: { kind: "local", operator: "claude-code", version: "field-test-2026-12-23", rubric_version: RUBRIC_VERSION },
    started_at: `${date}T00:00:00Z`,
    finished_at: `${date}T00:00:00Z`,
    summary: `${old.level ?? ""}`.trim() || undefined,
    static: old.static ?? {},
    journeys: [{
      key: "purchase",
      task: String(old.task ?? "Buy one item").slice(0, 500),
      outcome,
      door: "browser",
      steps: journey.steps ?? undefined,
      stop_reason: journey.stop_reason ?? (String(journey.outcome).includes("(") ? String(journey.outcome) : undefined),
      blockers,
    }],
    findings: (old.findings ?? []).map((f: any) => ({
      ...f,
      recommendation: f.recommendation === "-" ? undefined : f.recommendation,
      conversion_lever: f.conversion_lever ?? undefined,
      evidence: [],
    })),
    protocol: { ucp: old.static?.ucp ? "declared" : "none", acp: old.static?.acp ? "declared" : "none" },
    beta: true,
  };
  const p = parseScanResult(candidate);
  if (!p.success) throw new Error(`${old.site}: ${JSON.stringify(p.error.flatten())}`);
  return p.data;
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const [input, outDir] = process.argv.slice(2);
  if (!input || !outDir) { console.error("usage: convertFieldTests <field-tests.json> <out-dir>"); process.exit(1); }
  mkdirSync(outDir, { recursive: true });
  const runs = JSON.parse(readFileSync(input, "utf8")) as any[];
  runs.forEach((old, i) => {
    const r = convert(old);
    const file = path.join(outDir, `${String(i + 1).padStart(2, "0")}-${r.site.replace(/^www\./, "")}.json`);
    writeFileSync(file, `${JSON.stringify(r, null, 2)}\n`);
    console.log(`${file}: ${r.findings.length} findings, ${r.journeys[0]!.outcome}`);
  });
}
