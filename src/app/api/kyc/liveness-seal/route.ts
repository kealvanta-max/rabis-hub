import { NextResponse } from "next/server";

import { rateLimit, clientKey } from "@/lib/rate-limit";
import { sealLiveness, livenessConfigured } from "@/lib/video-evidence";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Seal what the browser saw during the face check.
 *
 * Why this is a round trip
 * ------------------------
 * The signature needs a server secret, and a secret in the browser is not a
 * secret. So the browser reports its observations, the server signs them, and
 * the signature is what the submit route later trusts to have come from a
 * session that reached this endpoint.
 *
 * What this does and does not prove
 * ---------------------------------
 * It does **not** prove a face was present: the observations are the browser's
 * claim, and a determined attacker can call this endpoint with invented numbers.
 * What it does prove is that the claimant had to reach a rate-limited server
 * endpoint and obtain a signature bound to one specific clip URL, instead of
 * posting an arbitrary file. That is a meaningful increase in cost, and it is
 * the honest ceiling without server-side frame decoding.
 *
 * Anonymous on purpose: the face check happens during signup, before the account
 * exists. Rate-limited hard for the same reason.
 */
const CLIP_RE =
  /^https:\/\/res\.cloudinary\.com\/[A-Za-z0-9_-]{1,64}\/(?:image|video)\/upload\/rabis-kyc\/[A-Za-z0-9._/-]{1,200}$/;

export async function POST(request: Request) {
  const limit = await rateLimit(clientKey(request, "kyc:liveness-seal"), 20, 60);
  if (!limit.success) {
    return NextResponse.json(
      { ok: false, error: "Too many requests. Please wait a moment." },
      { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil((limit.resetAt - Date.now()) / 1000))) } }
    );
  }

  if (!livenessConfigured()) {
    return NextResponse.json(
      { ok: false, error: "The recording check is not configured on this server." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 });
  }

  const clip = typeof body.clip === "string" ? body.clip.trim() : "";
  if (!CLIP_RE.test(clip)) {
    // Only clips in our own KYC folder may be sealed.
    return NextResponse.json({ ok: false, error: "Unknown recording." }, { status: 400 });
  }

  const faceFrames = Number(body.faceFrames);
  if (!Number.isFinite(faceFrames) || faceFrames < 1 || faceFrames > 100_000) {
    return NextResponse.json({ ok: false, error: "No face was reported in that recording." }, { status: 422 });
  }

  const proof = sealLiveness({
    clip,
    faceFrames: Math.round(faceFrames),
    smiled: body.smiled === true,
    blinked: body.blinked === true,
    iat: Date.now(),
  });

  if (!proof) {
    return NextResponse.json({ ok: false, error: "Could not seal the recording check." }, { status: 503 });
  }

  return NextResponse.json({ ok: true, proof }, { headers: { "Cache-Control": "no-store" } });
}
