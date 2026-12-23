import type { Sql, Tx } from "./adapter.js";

/**
 * Where evidence bytes live. S3 when READINESS_EVIDENCE_BUCKET is set (needs s3:PutObject/GetObject on
 * the prefix for the server's role); otherwise Postgres (readiness.evidence_blobs), with the same caps.
 */
export interface EvidenceStore {
  kind: "pg" | "s3";
  put(args: { tx: Tx; evidenceId: string; merchantId: string | null; key: string; data: Buffer; contentType: string }): Promise<string | null>;
  get(args: { sql: Sql | Tx; evidenceId: string; storageKey: string | null }): Promise<Buffer | null>;
}

export const pgEvidenceStore: EvidenceStore = {
  kind: "pg",
  async put({ tx, evidenceId, merchantId, data }) {
    await tx`INSERT INTO readiness.evidence_blobs (evidence_id, merchant_id, data) VALUES (${evidenceId}, ${merchantId}, ${data})`;
    return null;
  },
  async get({ sql, evidenceId }) {
    const [row] = await sql<{ data: Buffer }[]>`SELECT data FROM readiness.evidence_blobs WHERE evidence_id = ${evidenceId}`;
    return row ? Buffer.from(row.data) : null;
  },
};

/** Minimal S3 client surface, so tests can pass a fake and the SDK stays an optional dependency. */
export interface S3Like {
  putObject(bucket: string, key: string, body: Buffer, contentType: string): Promise<void>;
  getObject(bucket: string, key: string): Promise<Buffer | null>;
}

export function s3EvidenceStore(client: S3Like, bucket: string, prefix: string): EvidenceStore {
  const clean = prefix.replace(/^\/+|\/+$/g, "");
  return {
    kind: "s3",
    async put({ evidenceId, merchantId, data, contentType }) {
      const storageKey = `${clean}/${merchantId ?? "unassigned"}/${evidenceId}`;
      await client.putObject(bucket, storageKey, data, contentType);
      return storageKey;
    },
    async get({ storageKey }) {
      return storageKey ? client.getObject(bucket, storageKey) : null;
    },
  };
}

/** S3 through the AWS SDK (default credential chain: the instance role on EC2). Loaded only when configured. */
export async function awsS3(region: string): Promise<S3Like> {
  const mod = "@aws-sdk/client-s3";
  const { S3Client, PutObjectCommand, GetObjectCommand } = await import(mod);
  const client = new S3Client({ region });
  return {
    async putObject(bucket, key, body, contentType) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, ServerSideEncryption: "AES256" }));
    },
    async getObject(bucket, key) {
      try {
        const out = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        const bytes = await out.Body.transformToByteArray();
        return Buffer.from(bytes);
      } catch (e: any) {
        if (e?.name === "NoSuchKey") return null;
        throw e;
      }
    },
  };
}
