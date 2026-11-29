import { describe, it, expect } from "vitest";
import { labMerchantId, merchantLabLabel, parseLabValue, signLabToken } from "../src/labToken.js";

const SECRET = "test-secret-0123456789";
const now = Date.parse("2026-11-13T10:00:00Z");
const in1h = Math.floor(now / 1000) + 3600;

describe("signed lab links", () => {
  it("verifies a token it minted", () => {
    const t = signLabToken("claude-chrome-checkout-1", in1h, SECRET);
    expect(parseLabValue(t, SECRET, now)).toEqual({ label: "claude-chrome-checkout-1", verified: true, expiresAt: in1h });
  });

  it("downgrades a bare label to claimed", () => {
    expect(parseLabValue("chatgpt-agent-1", SECRET, now)).toEqual({ label: "chatgpt-agent-1", verified: false });
  });

  it("downgrades a forged, tampered or expired token to claimed", () => {
    const t = signLabToken("human-chrome-1", in1h, SECRET);
    expect(parseLabValue(t, "other-secret", now)?.verified).toBe(false);
    expect(parseLabValue(t.replace("human-chrome-1", "human-chrome-2"), SECRET, now)?.verified).toBe(false);
    expect(parseLabValue(t.replace(String(in1h), String(in1h + 999)), SECRET, now)?.verified).toBe(false);
    expect(parseLabValue(t, SECRET, (in1h + 1) * 1000)?.verified).toBe(false);
    // the label part is still kept, as a claim
    expect(parseLabValue(t, "other-secret", now)?.label).toBe("human-chrome-1");
  });

  it("never verifies without a secret", () => {
    const t = signLabToken("human-chrome-1", in1h, SECRET);
    expect(parseLabValue(t, undefined, now)?.verified).toBe(false);
  });

  it("rejects junk", () => {
    expect(parseLabValue("<script>", SECRET, now)).toBeNull();
    expect(parseLabValue("a".repeat(200), SECRET, now)).toBeNull();
    expect(parseLabValue(undefined, SECRET, now)).toBeNull();
    expect(() => signLabToken("bad label", in1h, SECRET)).toThrow();
  });

  describe("merchant test runs", () => {
    const A = "mer_T0D099B6", B = "mer_ABCDEFGH";
    const label = merchantLabLabel(A, "claude-01");

    it("verifies only on the owning merchant's site", () => {
      const t = signLabToken(label, in1h, SECRET);
      expect(parseLabValue(t, SECRET, now, { merchantId: A })).toEqual({ label, verified: true, expiresAt: in1h });
      expect(parseLabValue(t, SECRET, now, { merchantId: B })?.verified).toBe(false);
      expect(parseLabValue(t, SECRET, now)?.verified).toBe(false); // honeypot
      expect(labMerchantId(label)).toBe(A);
      expect(labMerchantId("claude-chrome-checkout-1")).toBeNull();
    });

    it("can't be made from a uHoney link, or turned into one", () => {
      // A uHoney signature over the same label/expiry doesn't verify as a merchant run, and back.
      const forged = `${label}~${in1h}~${signLabToken("claude-chrome-checkout-1", in1h, SECRET).split("~")[2]}`;
      expect(parseLabValue(forged, SECRET, now, { merchantId: A })?.verified).toBe(false);
      const t = signLabToken(label, in1h, SECRET);
      const renamed = t.replace(label, `m.${B}.claude-01`);
      expect(parseLabValue(renamed, SECRET, now, { merchantId: B })?.verified).toBe(false);
    });

    it("rejects malformed merchant labels", () => {
      expect(() => signLabToken("m.not-a-merchant.x", in1h, SECRET)).toThrow();
      expect(() => merchantLabLabel(A, "Has Spaces")).toThrow();
    });
  });
});
