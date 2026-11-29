import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { audit } from "../audit.js";

/**
 * Training dataset downloads (infrastructure/dataset/README.md). Lists the nightly snapshots the
 * export writes to ~/datasets on the server (mounted read-only at config.datasetsDir) and streams
 * one file at a time. Only the known files of a dated snapshot can be read; every download is
 * audit-logged. The same files are in S3 (config.datasetBucket).
 */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const DATASET_FILES = ["visits.parquet", "runs.parquet", "pages.parquet", "events.parquet", "manifest.json", "README.md"] as const;
const TYPES: Record<string, string> = { ".parquet": "application/vnd.apache.parquet", ".json": "application/json", ".md": "text/markdown; charset=utf-8" };

async function snapshot(dir: string, date: string) {
  const files = [];
  for (const name of DATASET_FILES) {
    try { files.push({ name, bytes: (await stat(path.join(dir, date, name))).size }); } catch { /* not in this snapshot */ }
  }
  let manifest: Record<string, any> | null = null;
  try { manifest = JSON.parse(await readFile(path.join(dir, date, "manifest.json"), "utf8")); } catch { /* older or partial snapshot */ }
  return {
    date, files,
    generatedAt: manifest?.generated_at ?? null,
    codeVersion: manifest?.code_version ?? null,
    featureVersions: manifest?.feature_versions ?? [],
    rows: manifest?.rows ?? null,
    labelledVisits: manifest?.labelled_visits ?? null,
    labelBalance: manifest?.label_balance ?? {},
    labelAgents: manifest?.label_agents ?? {},
  };
}

export function registerDatasetRoutes(app: FastifyInstance) {
  app.get("/api/datasets", async (request) => {
    const dir = config.datasetsDir;
    let dates: string[] = [];
    try { dates = (await readdir(dir)).filter((d) => DATE_RE.test(d)).sort().reverse(); } catch { /* not mounted yet */ }
    const snapshots = await Promise.all(dates.slice(0, 60).map((d) => snapshot(dir, d)));
    await audit(request.adminSession!.adminUserId, "list_datasets", null, null, { count: snapshots.length });
    return { bucket: config.datasetBucket || null, s3Prefix: config.datasetBucket ? `s3://${config.datasetBucket}/datasets/` : null, snapshots };
  });

  app.get<{ Params: { date: string; file: string } }>("/api/datasets/:date/:file", async (request, reply) => {
    const { date, file } = request.params;
    if (!DATE_RE.test(date) || !(DATASET_FILES as readonly string[]).includes(file)) return reply.status(404).send({ error: { code: "not_found", message: "Not found" } });
    const full = path.join(config.datasetsDir, date, file);
    try { await stat(full); } catch { return reply.status(404).send({ error: { code: "not_found", message: "Not in this snapshot" } }); }
    await audit(request.adminSession!.adminUserId, "download_dataset", `${date}/${file}`, null, {});
    return reply
      .header("Content-Type", TYPES[path.extname(file)] ?? "application/octet-stream")
      .header("Content-Disposition", `attachment; filename="uhoney-${date}-${file}"`)
      .header("Cache-Control", "no-store")
      .send(createReadStream(full));
  });
}
