import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { ping, pushResult, queuedRequests, type RunnerClient } from "./push.js";

/**
 * Agent Readiness runner CLI, for scans run from a Claude Code session (docs/agent-readiness/product-discovery.md §0.6).
 *
 *   readiness ping                                   check the tunnel, the token and the evidence setting
 *   readiness requests                               scan requests waiting in the dashboards
 *   readiness push <result.json|dir> [--evidence <dir>] [--request <id>]
 *                                                    submit one result (or every *.json in a directory)
 *
 * Config (environment, or ~/.config/uhoney/readiness.env with KEY=value lines; never printed):
 *   READINESS_API_URL     default http://127.0.0.1:18095 (infrastructure/aws/readiness-tunnel.sh)
 *   READINESS_RUNNER_TOKEN  rk_… from Admin → Readiness → Settings → Runner tokens
 */

function loadEnvFile() {
  const file = process.env.READINESS_ENV_FILE ?? path.join(homedir(), ".config", "uhoney", "readiness.env");
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
  }
}

function client(): RunnerClient {
  loadEnvFile();
  const token = process.env.READINESS_RUNNER_TOKEN ?? "";
  if (!/^rk_[A-Za-z0-9]{40}$/.test(token)) {
    console.error("READINESS_RUNNER_TOKEN is missing or malformed. Create one in Admin → Readiness → Settings → Runner tokens and put it in ~/.config/uhoney/readiness.env.");
    process.exit(2);
  }
  return { baseUrl: process.env.READINESS_API_URL ?? "http://127.0.0.1:18095", token };
}

const flag = (args: string[], name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === "ping") {
    const r = await ping(client());
    console.log(JSON.stringify({ ok: r.ok, token: r.token, evidence: r.evidence, agents: r.agents.map((a) => `${a.agent_id} (${a.status})`) }, null, 2));
    return;
  }
  if (cmd === "requests") {
    const r = await queuedRequests(client());
    if (!r.requests.length) console.log("No scan requests waiting.");
    for (const q of r.requests) console.log(`${q.request_id}  ${q.host}  ${q.depth}  ${q.agent_id}  ${q.status}  by ${q.requested_by}${q.note ? `  "${q.note}"` : ""}`);
    return;
  }
  if (cmd === "push") {
    const target = args[0];
    if (!target) throw new Error("push needs a result file or a directory of result files");
    const files = statSync(target).isDirectory() ? readdirSync(target).filter((f) => f.endsWith(".json")).sort().map((f) => path.join(target, f)) : [target];
    const c = client();
    for (const file of files) {
      const input = JSON.parse(readFileSync(file, "utf8"));
      const evidenceDir = flag(args, "--evidence") ?? path.join(path.dirname(file), path.parse(file).name);
      console.log(`\n${path.basename(file)}`);
      await pushResult(c, input, { evidenceDir, requestId: flag(args, "--request"), log: (m) => console.log(`  ${m}`) });
    }
    return;
  }
  console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(5, 17).map((l) => l.replace(/^ \* ?/, "")).join("\n"));
  process.exit(cmd ? 1 : 0);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
