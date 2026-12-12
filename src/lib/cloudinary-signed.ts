import "server-only";
import crypto from "node:crypto";
import { MAX_UPLOAD_BYTES, UPLOAD_FOLDER, type FileKind, sniffFileKind } from "@/lib/file-kind";
import { readBytes, RequestError } from "@/lib/request-body";

export interface EvidenceRef {
  /** Includes the format, which is part of the signed delivery path. */
  publicId: string;
  resourceType: FileKind;
}

export function cloudName() {
  const name = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME?.trim();
  return name && /^[a-zA-Z0-9_-]{1,64}$/.test(name) ? name : null;
}

/** Parse old records for review only. Never sign a transform or an arbitrary path. */
export function publicIdFromUrl(value: unknown): EvidenceRef | null {
  const name = cloudName();
  if (!name || typeof value !== "string" || value.length > 512) return null;
  const match = /^https:\/\/res\.cloudinary\.com\/([\w-]+)\/(image|video)\/(?:authenticated|upload|private)\/(?:s--[\w-]{6,}--\/)?(?:v\d+\/)?(rabis-kyc\/[\w-]+\.[a-zA-Z0-9]{2,5})$/.exec(value);
  if (match && match[1] === name) return { publicId: match[3], resourceType: match[2] as FileKind };
  if (!/^rabis-kyc\/[\w-]+\.[a-zA-Z0-9]{2,5}$/.test(value)) return null;
  return { publicId: value, resourceType: /\.(mp4|webm|mov|m4v|ogv)$/i.test(value) ? "video" : "image" };
}

/** New applications may use only our immutable, randomly named authenticated originals. */
export function stagingId(value: unknown, kind: FileKind): string | null {
  const ref = publicIdFromUrl(value);
  if (!ref || ref.resourceType !== kind || typeof value !== "string" ||
      !value.startsWith(`https://res.cloudinary.com/${cloudName()}/${kind}/authenticated/`)) return null;
  const match = /^rabis-kyc\/([a-f0-9]{32})\.(jpg|jpeg|webm|mp4|mov)$/.exec(ref.publicId);
  if (!match || (kind === "image") !== ["jpg", "jpeg"].includes(match[2])) return null;
  return match[1];
}

/**
 * Cloudinary's signed delivery path uses the *first eight* base64url characters
 * of SHA-1(path + secret), not an API upload signature. It does NOT expire.
 * Only this server may use it. The reviewer gets bytes after authorization,
 * never a reusable CDN link, token, redirect or Next Image cache entry.
 */
export function buildServerFetchUrl(ref: EvidenceRef): string | null {
  const name = cloudName();
  const secret = process.env.CLOUDINARY_API_SECRET?.trim();
  if (!name || !secret || !/^rabis-kyc\/[\w-]+\.[a-zA-Z0-9]{2,5}$/.test(ref.publicId)) return null;
  const signature = crypto.createHash("sha1").update(ref.publicId + secret).digest("base64url").slice(0, 8);
  return `https://res.cloudinary.com/${name}/${ref.resourceType}/authenticated/s--${signature}--/${ref.publicId}`;
}

export const fileDigest = (bytes: Uint8Array) => crypto.createHash("sha256").update(bytes).digest("hex");

/** No redirect, no fallback to public delivery, no processing changed bytes. */
export async function fetchEvidence(value: unknown, kind: FileKind, expectedHash: string) {
  const ref = publicIdFromUrl(value);
  const url = ref?.resourceType === kind && buildServerFetchUrl(ref);
  const unavailable = new RequestError(503, "kyc-evidence-unavailable", "The private file could not be opened. Try again or ask Rabi for help.");
  if (!url) throw unavailable;
  try {
    const response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12_000) });
    if (!response.ok) throw unavailable;
    const bytes = await readBytes(response, MAX_UPLOAD_BYTES);
    if (sniffFileKind(bytes) !== kind || fileDigest(bytes) !== expectedHash) throw unavailable;
    return bytes;
  } catch { throw unavailable; }
}

export const VIEW_TTL_SECONDS = 300;

export function signingConfigured(): boolean {
  return Boolean(cloudName() && process.env.CLOUDINARY_API_SECRET?.trim());
}

/**
 * Short-lived links into the admin evidence proxy. The token binds the member
 * id, the evidence slot and the expiry; the proxy re-checks the caller is an
 * admin on every request. A leaked link is worthless outside an admin session
 * and worthless five minutes later.
 */
export function signAdminLink(uid: string, slot: string, exp: number): string {
  const secret = process.env.CLOUDINARY_API_SECRET?.trim() ?? process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim() ?? "";
  return crypto.createHmac("sha256", `admin-evidence:${secret}`).update(`${uid}|${slot}|${exp}`).digest("base64url").slice(0, 32);
}

export function verifyAdminLink(uid: string, slot: string, exp: number, signature: unknown, now = Date.now()): boolean {
  if (typeof signature !== "string" || !Number.isSafeInteger(exp) || exp * 1000 < now - 5000) return false;
  const expected = signAdminLink(uid, slot, exp);
  return typeof signature === "string" && signature.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

export function sign(params: Record<string, string>, secret: string) {
  const toSign = Object.keys(params).sort().map((key) => `${key}=${params[key]}`).join("&");
  return crypto.createHash("sha1").update(toSign + secret).digest("hex");
}

/** Only called for expired, unclaimed staging entries; never accept a caller's URL. */
export async function removeStagedFile(id: string, kind: FileKind): Promise<boolean> {
  const cloud = cloudName();
  const key = process.env.CLOUDINARY_API_KEY?.trim();
  const secret = process.env.CLOUDINARY_API_SECRET?.trim();
  if (!cloud || !key || !secret || !/^[a-f0-9]{32}$/.test(id)) return false;
  const params = { public_id: `${UPLOAD_FOLDER}/${id}`, type: "authenticated", timestamp: String(Math.floor(Date.now() / 1000)) };
  const response = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/${kind}/destroy`, {
    method: "POST", body: new URLSearchParams({ ...params, api_key: key, signature: sign(params, secret) }),
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(6_000),
  });
  if (!response.ok) return false;
  const data = await response.json();
  return data.result === "ok" || data.result === "not found";
}
