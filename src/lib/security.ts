import crypto from "node:crypto";

export const MAX_IMAGE_BYTES = 950_000; // Per-photo cap
export const MAX_PHOTOS_COUNT = 4;
export const MAX_TOTAL_PHOTOS_BYTES = 2_800_000; // Safely below Vercel 4.5 MB JSON body cap

export interface ValidatedPhoto {
  buffer: Buffer;
  mime: string;
  ext: string;
}

export function stripHeaderInjection(input: unknown, maxLen = 200): string {
  return String(input ?? "")
    .replace(/[\r\n\0]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function sanitizeMultiline(input: unknown, maxLen = 600): string {
  return String(input ?? "")
    .replace(/\0/g, "")
    .trim()
    .slice(0, maxLen);
}

export function escapeHtml(input: unknown): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escapeXml(input: unknown): string {
  return escapeHtml(input);
}

export function sanitizeImageUrl(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s || s.length > 500) return "";
  if (s.startsWith("/") && !s.startsWith("//")) return s;
  try {
    const parsed = new URL(s);
    if (parsed.protocol === "https:") return parsed.toString();
  } catch {
    return "";
  }
  return "";
}

export function normalizeUsE164(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const digits = s.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return "";
  if (/^0+$/.test(digits)) return "";
  if (s.startsWith("+")) return `+${digits}`;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return `+${digits}`;
}

export function parsePhoneList(raw: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of String(raw ?? "").split(/[,;\n]+/)) {
    const e164 = normalizeUsE164(part);
    if (!e164 || seen.has(e164)) continue;
    seen.add(e164);
    out.push(e164);
  }
  return out;
}

export function parseEmailList(raw: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of String(raw ?? "").split(/[,;\s]+/)) {
    const clean = stripHeaderInjection(part, 160).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function isReservedTestEmail(email: unknown): boolean {
  const em = String(email ?? "").trim().toLowerCase();
  const dom = em.split("@", 2)[1] || "";
  if (!dom) return true;
  if (
    dom === "example.com" ||
    dom === "example.org" ||
    dom === "example.net" ||
    dom.endsWith(".example") ||
    dom.endsWith(".invalid") ||
    dom.endsWith(".test") ||
    dom.endsWith(".localhost")
  ) {
    return true;
  }
  return false;
}

export function isReservedTestPhone(e164: unknown): boolean {
  const digits = String(e164 ?? "").replace(/\D/g, "");
  // NANP fictional drama numbers 555-0100 through 555-0199
  if (digits.length === 11 && digits.startsWith("1") && digits.slice(4, 9) === "55501") {
    return true;
  }
  return false;
}

export function detectImageMimeAndValidate(buf: Buffer): { ok: true; mime: string; ext: string } | { ok: false; error: string } {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    return { ok: false, error: "Empty image buffer" };
  }
  if (buf.length > MAX_IMAGE_BYTES) {
    return { ok: false, error: "Image exceeds 950 KB limit" };
  }
  // JPEG: FF D8 FF
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ok: true, mime: "image/jpeg", ext: "jpg" };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ok: true, mime: "image/png", ext: "png" };
  }
  // WEBP: "RIFF"...."WEBP"
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { ok: true, mime: "image/webp", ext: "webp" };
  }
  // GIF: "GIF87a" / "GIF89a"
  const hdr6 = buf.subarray(0, 6).toString("ascii");
  if (hdr6 === "GIF87a" || hdr6 === "GIF89a") {
    return { ok: true, mime: "image/gif", ext: "gif" };
  }
  return { ok: false, error: "Unsupported image format (use JPEG, PNG, WEBP, or GIF)" };
}

export function parseValidatedDataUrl(dataUrl: unknown): {
  buffer: Buffer | null;
  mime: string;
  ext: string;
  error?: string;
} {
  const raw = String(dataUrl ?? "").trim();
  if (!raw) return { buffer: null, mime: "", ext: "" };
  const match = raw.match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) {
    return { buffer: null, mime: "", ext: "", error: "Invalid image payload encoding" };
  }
  const b64 = match[2].replace(/\s+/g, "");
  // Quick pre-decode length check (~1.7M base64 chars ~= 1.27 MB binary)
  if (b64.length > Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 16) {
    return { buffer: null, mime: "", ext: "", error: "Image payload exceeds size limit" };
  }
  const buf = Buffer.from(b64, "base64");
  const check = detectImageMimeAndValidate(buf);
  if (!check.ok) {
    return { buffer: null, mime: "", ext: "", error: check.error };
  }
  return { buffer: buf, mime: check.mime, ext: check.ext };
}

export function parseValidatedPhotoList(
  photosInput: unknown,
  singleFallback?: unknown
): { photos: ValidatedPhoto[]; error?: string } {
  const candidates: string[] = [];
  if (Array.isArray(photosInput)) {
    for (const item of photosInput) {
      const s = String(item ?? "").trim();
      if (s) candidates.push(s);
    }
  }
  if (candidates.length === 0 && singleFallback) {
    const s = String(singleFallback ?? "").trim();
    if (s) candidates.push(s);
  }
  if (candidates.length > MAX_PHOTOS_COUNT) {
    return { photos: [], error: `Maximum ${MAX_PHOTOS_COUNT} photos per submission.` };
  }

  const out: ValidatedPhoto[] = [];
  let totalBytes = 0;
  for (const raw of candidates) {
    const parsed = parseValidatedDataUrl(raw);
    if (parsed.error) {
      return { photos: [], error: parsed.error };
    }
    if (parsed.buffer) {
      totalBytes += parsed.buffer.length;
      if (totalBytes > MAX_TOTAL_PHOTOS_BYTES) {
        return { photos: [], error: "Combined photo size exceeds 2.8 MB limit." };
      }
      out.push({ buffer: parsed.buffer, mime: parsed.mime, ext: parsed.ext });
    }
  }
  return { photos: out };
}

// Sliding-window in-memory rate limiter (safe per-instance flood shield)
const RATE_BUCKETS = new Map<string, number[]>();

export function checkRateLimit(bucketKey: string, maxHits = 8, windowMs = 60_000): boolean {
  const now = Date.now();
  const cutoff = now - windowMs;
  const arr = (RATE_BUCKETS.get(bucketKey) || []).filter((ts) => ts > cutoff);
  if (arr.length >= maxHits) {
    RATE_BUCKETS.set(bucketKey, arr);
    return false;
  }
  arr.push(now);
  RATE_BUCKETS.set(bucketKey, arr);
  if (RATE_BUCKETS.size > 2000) {
    for (const [k, list] of RATE_BUCKETS.entries()) {
      if (!list.some((ts) => ts > cutoff)) RATE_BUCKETS.delete(k);
    }
  }
  return true;
}

export function verifyTwilioSignature(
  authToken: string,
  fullUrl: string,
  params: Record<string, string>,
  headerSignature: string
): boolean {
  if (!authToken || !fullUrl || !headerSignature) return false;
  const sortedKeys = Object.keys(params).sort();
  let signedData = fullUrl;
  for (const k of sortedKeys) {
    signedData += k + params[k];
  }
  const expected = crypto.createHmac("sha1", authToken).update(signedData, "utf8").digest("base64");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(headerSignature.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
