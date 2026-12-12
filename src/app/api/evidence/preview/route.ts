import { NextResponse } from "next/server";

import { rateLimit, clientKey } from "@/lib/rate-limit";
import { buildAccessUrls, publicIdFromUrl } from "@/lib/cloudinary-signed";
import { authenticateRequest } from "@/lib/server-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A short-lived signed URL so the uploader can see their own document.
 *
 * Why this exists
 * ---------------
 * Evidence is now `type: authenticated`. The signup page used to render the
 * stored URL straight into an <img> to show "here is the card you just took" —
 * and that URL no longer resolves without a signature. The member would have
 * photographed her Ghana Card and been shown a broken image, at the single most
 * anxious moment in the whole flow.
 *
 * Scope, deliberately narrow
 * --------------------------
 * This returns a signed link for **one asset in our own KYC folder**, valid for
 * five minutes, and nothing else. It is not an entitlement check: the caller
 * proves nothing about ownership, because at signup there is no account yet to
 * own anything.
 *
 * That is an acceptable trade only because of what the asset is at this point:
 * the caller had to upload those exact bytes seconds earlier through the
 * rate-limited, screened upload route, and the URL itself is unguessable. What
 * it is *not* is a way to read another member's documents — those live under the
 * admin-only route, which does check entitlement.
 *
 * Rate-limited hard, because a signing oracle is worth abusing.
 */
export async function POST(request: Request) {
  const limit = await rateLimit(clientKey(request, "evidence:preview"), 60, 60);
  if (!limit.success) {
    return NextResponse.json(
      { ok: false, error: "Too many requests. Please wait a moment." },
      { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil((limit.resetAt - Date.now()) / 1000))) } }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 });
  }

  const value = typeof body.url === "string" ? body.url : "";
  const ref = publicIdFromUrl(value);
  if (!ref) {
    return NextResponse.json({ ok: false, error: "Unknown document." }, { status: 400 });
  }

  /*
   * A signed-in member may only preview files whose public id contains her own
   * uid, which is how the upload route names them for authenticated callers.
   * Anonymous callers have no account yet and are limited to the five-minute,
   * unguessable-URL case described above.
   */
  const actor = await authenticateRequest(request);
  if (actor && !ref.publicId.includes(actor.uid)) {
    return NextResponse.json({ ok: false, error: "Not your document." }, { status: 403 });
  }

  const urls = buildAccessUrls(value);
  if (!urls) {
    return NextResponse.json(
      { ok: false, error: "Document access is not configured on this server." },
      { status: 503 }
    );
  }

  return NextResponse.json(
    { ok: true, url: urls.view, expiresAt: urls.expiresAt },
    { headers: { "Cache-Control": "no-store" } }
  );
}
