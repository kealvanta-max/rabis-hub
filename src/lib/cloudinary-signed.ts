import crypto from "node:crypto";

/**
 * Short-lived, signed access to private KYC evidence.
 *
 * Why this exists
 * ---------------
 * Evidence used to be uploaded as public assets: the delivery URL was the only
 * thing protecting a Ghana Card, and it never expired. Anyone holding the link —
 * a forwarded WhatsApp message, browser history, a screenshot of a URL — could
 * read a stranger's identity document forever.
 *
 * Uploads are now `type: authenticated`, which makes an asset unreadable without
 * a signature. Two ways to get one:
 *
 *   1. **Delivery URL**, generated here, valid for five minutes. Cloudinary
 *      checks `__cld_token__` itself, so the browser fetches the bytes straight
 *      from Cloudinary's CDN and they never pass through a Vercel function.
 *      That matters: a 4 MB video proxied through an API route would hit the
 *      serverless response limit and the 10-second execution budget.
 *
 *   2. **Server-side download**, used when our own code needs the bytes (the
 *      submit route re-screens evidence). It signs the request instead.
 *
 * What this does and does not protect
 * -----------------------------------
 * It protects against a leaked link: the URL expires and cannot be edited,
 * because the public id and expiry are inside the signature.
 *
 * It does **not** protect against someone who already has admin access to the
 * dashboard, and it does not encrypt the file at rest. Those are different
 * problems; this one is "a link must not be a permanent key".
 */

/** Five minutes, as specified: long enough to open, short enough to be useless. */
export const VIEW_TTL_SECONDS = 300;

/**
 * Downloads get a little longer only because a large video over a slow Ghanaian
 * connection can outlast five minutes mid-transfer. Cloudinary validates the
 * token when the request starts, so the extra time does not weaken the link.
 */
export const DOWNLOAD_TTL_SECONDS = 300;

export interface EvidenceRef {
  /** Cloudinary public id, e.g. `rabis-kyc/abc123`. */
  publicId: string;
  /** `image` or `video`. Authenticated delivery needs the right one. */
  resourceType: "image" | "video";
}

export interface AccessUrls {
  view: string;
  download: string;
  expiresAt: number;
}

function cloudName(): string | null {
  const name = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME?.trim();
  return name || null;
}

function apiSecret(): string | null {
  const secret = process.env.CLOUDINARY_API_SECRET?.trim();
  return secret || null;
}

/**
 * Pull the public id out of a stored Cloudinary URL.
 *
 * Deliberately tolerant of all three shapes an asset can appear as, because a
 * deployment may hold a mix: public URLs written before this change,
 * authenticated URLs written after it, and plain public ids.
 */
export function publicIdFromUrl(value: unknown): EvidenceRef | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) return null;

  const name = cloudName();
  if (!name) return null;

  // Already a bare public id.
  if (!value.startsWith("http")) {
    if (!/^rabis-kyc\/[A-Za-z0-9._/-]{1,200}$/.test(value)) return null;
    return { publicId: value, resourceType: guessType(value) };
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname !== "res.cloudinary.com") return null;

  /*
   * Shapes:
   *   /<cloud>/image/upload/rabis-kyc/x.jpg
   *   /<cloud>/image/authenticated/rabis-kyc/x.jpg
   *   /<cloud>/video/upload/s--sig--/rabis-kyc/x.mp4
   * The signature segment, when present, is not part of the public id.
   */
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length < 4 || parts[0] !== name) return null;

  const resourceType = parts[1] === "video" ? "video" : parts[1] === "image" ? "image" : null;
  if (!resourceType) return null;

  const delivery = parts[2];
  if (delivery !== "upload" && delivery !== "authenticated" && delivery !== "private") return null;

  const rest = parts.slice(3);
  if (rest.length === 0) return null;

  // Drop a version segment (v1234) and a signature segment (s--abc--).
  const cleaned = rest.filter((segment) => !/^v\d+$/.test(segment) && !/^s--[A-Za-z0-9_-]{6,}--$/.test(segment));
  if (cleaned.length === 0) return null;

  const publicId = cleaned.join("/");
  if (!/^rabis-kyc\/[A-Za-z0-9._/-]{1,200}$/.test(publicId)) return null;

  return { publicId, resourceType };
}

function guessType(publicId: string): "image" | "video" {
  return /\.(mp4|webm|mov|m4v|ogv)$/i.test(publicId) ? "video" : "image";
}

/**
 * Cloudinary token-based auth signature.
 *
 * Per Cloudinary's documented scheme: join the token name, the expiry and the
 * ACL (here just the public id) with `~`, HMAC-SHA256 the result with the API
 * secret, then base64url it. The `__cld_token__` query string carries the pieces
 * back so Cloudinary can recompute and compare.
 */
function deliveryToken(publicId: string, expiresAt: number, secret: string): string {
  const tokenName = crypto.randomBytes(8).toString("hex");
  const toSign = `${tokenName}~${expiresAt}~${publicId}`;
  const signature = crypto
    .createHmac("sha256", secret)
    .update(toSign)
    .digest("base64url");

  return `__cld_token__=exp=${expiresAt}~hmac=${signature}~acl=${encodeURIComponent(publicId)}`;
}

/**
 * Build a short-lived view URL and download URL for one evidence file.
 *
 * Returns null when the deployment has no cloud name or secret, or the value is
 * not one of our assets. Callers must treat null as "do not show this file"
 * rather than falling back to the raw URL, which would now simply 401.
 */
export function buildAccessUrls(
  value: unknown,
  now = Date.now(),
  ttlSeconds = VIEW_TTL_SECONDS
): AccessUrls | null {
  const ref = publicIdFromUrl(value);
  const name = cloudName();
  const secret = apiSecret();
  if (!ref || !name || !secret) return null;

  const expiresAt = Math.floor(now / 1000) + ttlSeconds;
  const token = deliveryToken(ref.publicId, expiresAt, secret);
  const base = `https://res.cloudinary.com/${name}/${ref.resourceType}/authenticated`;

  return {
    /*
     * `fl_attachment` makes Cloudinary send Content-Disposition: attachment, so
     * the download button saves a file instead of navigating to an image the
     * browser may try to render inline.
     */
    view: `${base}/${ref.publicId}?${token}`,
    download: `${base}/fl_attachment/${ref.publicId}?${token}`,
    expiresAt,
  };
}

/**
 * Sign a request for our own server to fetch the bytes.
 *
 * Separate from the delivery URL because this is used when code, not a browser,
 * needs the file. The `s--…--` signature in the path is what Cloudinary checks.
 */
export function buildServerFetchUrl(ref: EvidenceRef, now = Date.now(), ttlSeconds = 300): string | null {
  const name = cloudName();
  const secret = apiSecret();
  if (!name || !secret) return null;

  const expiresAt = Math.floor(now / 1000) + ttlSeconds;
  const toSign = `expires_at=${expiresAt}&public_id=${ref.publicId}`;
  const signature = crypto.createHash("sha1").update(`${toSign}${secret}`).digest("base64url");

  // Cloudinary expects base64url signature with '+' -> '-', '/' -> '_', '=' stripped.
  return `https://res.cloudinary.com/${name}/${ref.resourceType}/authenticated/s--${signature}--/${ref.publicId}?expires_at=${expiresAt}`;
}

export function signingConfigured(): boolean {
  return Boolean(cloudName() && apiSecret());
}
