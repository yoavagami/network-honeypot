import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signed lab links. `?lab=<token>` with token = `<label>~<expiresUnix>~<sig>` marks a browser as a
 * controlled test run we started ourselves (ground truth). sig = first 22 chars of base64url
 * HMAC-SHA256(secret, "<label>~<expiresUnix>"). The secret (LAB_LINK_SECRET) is shared by the
 * honeypot (verifies) and admin-api (mints) only.
 *
 * An unsigned `?lab=<label>` is still recorded, as a *claimed* label: useful when browsing the
 * data, never used as ground truth (training, the release gate, known clusters), because any
 * visitor can type it.
 *
 * Merchant test runs: labels `m.<merchant_id>.<name>` are created by a merchant (or by a uHoney admin
 * for that merchant) from the dashboard. Their signature covers a different payload ("m:" prefix), so a
 * uHoney link can never be turned into a merchant one or back, and the merchant id inside the label
 * lets merchant-api accept the run only on that merchant's own site key.
 */

export const LAB_LABEL_RE = /^[A-Za-z0-9._-]{1,64}$/;
const TOKEN_RE = /^([A-Za-z0-9._-]{1,64})~(\d{9,11})~([A-Za-z0-9_-]{22})$/;
/** Longest a minted link may live. */
export const LAB_LINK_MAX_TTL_S = 30 * 24 * 3600;

export interface LabIdentity {
  label: string;
  verified: boolean;
  /** Unix seconds; only for verified tokens. */
  expiresAt?: number;
}

/** `m.<merchant_id>.<name>`: a merchant's own test run. */
export const MERCHANT_LAB_LABEL_RE = /^m\.(mer_[0-9A-HJKMNP-TV-Z]{8})\.([a-z0-9][a-z0-9-]{0,39})$/;

function sign(secret: string, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url").slice(0, 22);
}
/** What the signature covers: merchant runs are domain-separated from uHoney's own. */
const signedPayload = (label: string, exp: string | number) => `${label.startsWith("m.") ? "m:" : ""}${label}~${exp}`;

/** The merchant a merchant-run label belongs to, or null for uHoney's own labels. */
export function labMerchantId(label: string): string | null {
  return MERCHANT_LAB_LABEL_RE.exec(label)?.[1] ?? null;
}

export function merchantLabLabel(merchantId: string, name: string): string {
  const label = `m.${merchantId}.${name}`;
  if (!MERCHANT_LAB_LABEL_RE.test(label)) throw new Error("invalid merchant lab label");
  return label;
}

export function signLabToken(label: string, expiresAtUnix: number, secret: string): string {
  if (!LAB_LABEL_RE.test(label)) throw new Error("invalid lab label");
  if (label.startsWith("m.") && !MERCHANT_LAB_LABEL_RE.test(label)) throw new Error("labels starting with m. are reserved for merchant runs");
  if (!secret) throw new Error("LAB_LINK_SECRET is not set");
  const exp = Math.floor(expiresAtUnix);
  return `${label}~${exp}~${sign(secret, signedPayload(label, exp))}`;
}

/**
 * Reads a `?lab=` value or `hp_lab` cookie. Returns a verified identity for a valid, unexpired
 * token; a claimed (unverified) identity for a bare label, or for a token that fails
 * verification (its label part); null for anything else.
 *
 * A merchant run (`m.<merchant_id>.…`) only verifies for that merchant (`opts.merchantId`): on the
 * honeypot or another merchant's site it is recorded as claimed.
 */
export function parseLabValue(value: unknown, secret: string | undefined, nowMs: number = Date.now(), opts: { merchantId?: string } = {}): LabIdentity | null {
  if (typeof value !== "string" || value.length > 120) return null;
  const m = TOKEN_RE.exec(value);
  if (m) {
    const [, label, exp, sig] = m as unknown as [string, string, string, string];
    const expiresAt = Number(exp);
    if (secret) {
      const expected = Buffer.from(sign(secret, signedPayload(label, exp)));
      const got = Buffer.from(sig);
      const owner = labMerchantId(label);
      const scopeOk = label.startsWith("m.") ? owner !== null && owner === opts.merchantId : true;
      if (scopeOk && expected.length === got.length && timingSafeEqual(expected, got) && expiresAt * 1000 > nowMs) {
        return { label, verified: true, expiresAt };
      }
    }
    return { label, verified: false };
  }
  return LAB_LABEL_RE.test(value) ? { label: value, verified: false } : null;
}
