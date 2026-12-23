import type { Sql, Tx } from "./adapter.js";

/**
 * Where evidence bytes live.
 *  - Screenshots: S3 only (READINESS_EVIDENCE_BUCKET, or DATASET_BUCKET in the host). Without a bucket,
 *    image uploads are refused and runners are told screenshots are off.
 *  - Text evidence (DOM snippets, ≤200 KB each): Postgres (readiness.evidence_blobs).
 *
 * The bucket is versioned, so a plain DELETE would only add a delete marker and keep the bytes billed.
 * We record each object's VersionId at upload and delete that version, which removes the bytes for good.
 */
export interface StoredObject { storageKey: string | null; version: string | null }
export interface EvidenceRef { evidenceId: string; storageKey: string | null; version: string | null }

export interface EvidenceStore {
  kind: "pg" | "s3";
  put(args: { tx: Tx; evidenceId: string; merchantId: string | null; key: string; data: Buffer; contentType: string }): Promise<StoredObject>;
  get(args: { sql: Sql | Tx; evidenceId: string; storageKey: string | null }): Promise<Buffer | null>;
  /** Permanently removes the bytes. Returns the evidence ids that could not be removed (their rows are kept). */
  remove(args: { sql: Sql | Tx; items: EvidenceRef[] }): Promise<Set<string>>;
}

export const pgEvidenceStore: EvidenceStore = {
  kind: "pg",
  async put({ tx, evidenceId, merchantId, data }) {
    await tx`INSERT INTO readiness.evidence_blobs (evidence_id, merchant_id, data) VALUES (${evidenceId}, ${merchantId}, ${data})`;
    return { storageKey: null, version: null };
  },
  async get({ sql, evidenceId }) {
    const [row] = await sql<{ data: Buffer }[]>`SELECT data FROM readiness.evidence_blobs WHERE evidence_id = ${evidenceId}`;
    return row ? Buffer.from(row.data) : null;
  },
  async remove({ sql, items }) {
    if (items.length) await sql`DELETE FROM readiness.evidence_blobs WHERE evidence_id IN ${sql(items.map((i) => i.evidenceId))}`;
    return new Set();
  },
};

/** Minimal S3 client surface, so tests can pass a fake and the SDK stays out of the module's imports. */
export interface S3Like {
  putObject(bucket: string, key: string, body: Buffer, contentType: string): Promise<{ versionId?: string | null }>;
  getObject(bucket: string, key: string): Promise<Buffer | null>;
  /** Deletes the given objects (the given version when known). Returns the keys that failed. */
  deleteObjects(bucket: string, objects: Array<{ key: string; versionId?: string | null }>): Promise<Set<string>>;
}

export function s3EvidenceStore(client: S3Like, bucket: string, prefix: string): EvidenceStore {
  const clean = prefix.replace(/^\/+|\/+$/g, "");
  return {
    kind: "s3",
    async put({ evidenceId, merchantId, data, contentType }) {
      const storageKey = `${clean}/${merchantId ?? "unassigned"}/${evidenceId}`;
      const out = await client.putObject(bucket, storageKey, data, contentType);
      return { storageKey, version: out.versionId ?? null };
    },
    async get({ storageKey }) {
      return storageKey ? client.getObject(bucket, storageKey) : null;
    },
    async remove({ items }) {
      const failed = new Set<string>();
      const withKey = items.filter((i) => i.storageKey);
      for (let i = 0; i < withKey.length; i += 1000) {
        const batch = withKey.slice(i, i + 1000);
        let bad: Set<string>;
        try {
          bad = await client.deleteObjects(bucket, batch.map((b) => ({ key: b.storageKey!, versionId: b.version })));
        } catch {
          bad = new Set(batch.map((b) => b.storageKey!));
        }
        for (const b of batch) if (bad.has(b.storageKey!)) failed.add(b.evidenceId);
      }
      return failed;
    },
  };
}

/** S3 through the AWS SDK (default credential chain: the instance role on EC2). */
export async function awsS3(region: string): Promise<S3Like> {
  const mod = "@aws-sdk/client-s3";
  const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectsCommand } = await import(mod);
  const client = new S3Client({ region });
  return {
    async putObject(bucket, key, body, contentType) {
      const out = await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, ServerSideEncryption: "AES256" }));
      return { versionId: out.VersionId ?? null };
    },
    async getObject(bucket, key) {
      try {
        const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return Buffer.from(await out.Body.transformToByteArray());
      } catch (e: any) {
        if (e?.name === "NoSuchKey") return null;
        throw e;
      }
    },
    async deleteObjects(bucket, objects) {
      const out = await client.send(new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: { Quiet: true, Objects: objects.map((o) => ({ Key: o.key, ...(o.versionId ? { VersionId: o.versionId } : {}) })) },
      }));
      return new Set<string>((out.Errors ?? []).filter((e: any) => e.Code !== "NoSuchKey" && e.Code !== "NoSuchVersion").map((e: any) => e.Key as string));
    },
  };
}

/** In-memory S3 for tests and local development (never used in production). */
export function memoryS3(): S3Like & { objects: Map<string, Buffer>; failKeys: Set<string> } {
  const objects = new Map<string, Buffer>();
  const failKeys = new Set<string>();
  let n = 0;
  return {
    objects,
    failKeys,
    async putObject(_b, key, body) { objects.set(key, body); return { versionId: `v${++n}` }; },
    async getObject(_b, key) { return objects.get(key) ?? null; },
    async deleteObjects(_b, objs) {
      const failed = new Set<string>();
      for (const o of objs) (failKeys.has(o.key) ? failed.add(o.key) : objects.delete(o.key));
      return failed;
    },
  };
}
