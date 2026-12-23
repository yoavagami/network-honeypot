/**
 * Evidence capture: what runners may upload (Admin → Readiness → Settings → Evidence capture).
 * The server sends the current settings to the runner when a run opens, and enforces the caps again
 * on upload, so a runner that ignores them can't store large images.
 */

export const RESOLUTIONS = {
  low: { max_width: 960, quality: 50 },
  standard: { max_width: 1280, quality: 60 },
  high: { max_width: 1600, quality: 75 },
} as const;
export type Resolution = keyof typeof RESOLUTIONS;

export interface EvidenceSettings {
  enabled: boolean;
  resolution: Resolution;
  failures_only: boolean;
}

export const DEFAULT_EVIDENCE: EvidenceSettings = { enabled: true, resolution: "standard", failures_only: false };

/** Hard ceilings, whatever the setting: bytes per image and images per run. */
export const MAX_IMAGE_BYTES: Record<Resolution, number> = { low: 200_000, standard: 350_000, high: 700_000 };
export const MAX_IMAGES_PER_RUN = 80;
export const MAX_TEXT_EVIDENCE_BYTES = 200_000;

export const IMAGE_TYPES = ["image/jpeg", "image/webp", "image/png"] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

export function runnerEvidencePolicy(s: EvidenceSettings) {
  const r = RESOLUTIONS[s.resolution];
  return { enabled: s.enabled, resolution: s.resolution, max_width: r.max_width, quality: r.quality, failures_only: s.failures_only, max_bytes: MAX_IMAGE_BYTES[s.resolution], max_images: MAX_IMAGES_PER_RUN };
}

/**
 * Reads the pixel size from an image's header without decoding it. Returns null for anything that
 * isn't a well-formed JPEG, PNG or WebP (the upload is then refused).
 */
export function imageSize(buf: Uint8Array): { type: ImageType; width: number; height: number } | null {
  const u16be = (o: number) => (buf[o]! << 8) | buf[o + 1]!;
  const u16le = (o: number) => buf[o]! | (buf[o + 1]! << 8);
  const u24le = (o: number) => buf[o]! | (buf[o + 1]! << 8) | (buf[o + 2]! << 16);
  const u32be = (o: number) => ((buf[o]! << 24) >>> 0) + (buf[o + 1]! << 16) + (buf[o + 2]! << 8) + buf[o + 3]!;
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { type: "image/png", width: u32be(16), height: u32be(20) };
  }
  if (buf.length >= 30 && String.fromCharCode(...buf.subarray(0, 4)) === "RIFF" && String.fromCharCode(...buf.subarray(8, 12)) === "WEBP") {
    const chunk = String.fromCharCode(...buf.subarray(12, 16));
    if (chunk === "VP8X") return { type: "image/webp", width: u24le(24) + 1, height: u24le(27) + 1 };
    if (chunk === "VP8 " && buf.length >= 30) return { type: "image/webp", width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
    if (chunk === "VP8L" && buf.length >= 25) {
      const b = buf.subarray(21, 25);
      const width = 1 + (((b[1]! & 0x3f) << 8) | b[0]!);
      const height = 1 + (((b[3]! & 0x0f) << 10) | (b[2]! << 2) | ((b[1]! & 0xc0) >> 6));
      return { type: "image/webp", width, height };
    }
    return null;
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let o = 2;
    while (o + 9 < buf.length) {
      if (buf[o] !== 0xff) return null;
      const marker = buf[o + 1]!;
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { o += 2; continue; }
      const len = u16be(o + 2);
      // SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { type: "image/jpeg", height: u16be(o + 5), width: u16be(o + 7) };
      }
      o += 2 + len;
    }
    return null;
  }
  return null;
}
