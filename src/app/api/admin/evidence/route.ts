import { NextResponse } from "next/server";

import { authenticateRequest } from "@/lib/server-auth";
import { buildAccessUrls, signingConfigured, VIEW_TTL_SECONDS } from "@/lib/cloudinary-signed";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Issue short-lived signed URLs for one member's evidence.
 *
 * Admin only. The browser never sees the raw stored URL and never sees the API
 * secret: it asks for this member's documents, and gets back links that expire
 * in five minutes and cannot be edited into access to anyone else's file.
 *
 * Why the admin page calls this instead of holding the URLs
 * --------------------------------------------------------
 * Evidence is now `type: authenticated`, so the stored URL is inert on its own.
 * The dashboard reads Firestore directly in the browser, so the value it holds
 * is a public id or a URL with no signature. This route is what turns that into
 * something viewable, briefly.
 */
export async function POST(request: Request) {
  const actor = await authenticateRequest(request);
  if (!actor) return NextResponse.json({ ok: false, error: "Sign in required" }, { status: 401 });
  if (!actor.admin) return NextResponse.json({ ok: false, error: "Admin access required" }, { status: 403 });

  const limit = await rateLimit(`admin:evidence:${actor.uid}`, 120, 60);
  if (!limit.success) {
    return NextResponse.json(
      { ok: false, error: "Too many document requests. Please wait a moment." },
      { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil((limit.resetAt - Date.now()) / 1000))) } }
    );
  }

  if (!signingConfigured()) {
    /*
     * No secret means no signatures, which means no way to read the files at
     * all. Say so plainly rather than handing back URLs that will 401.
     */
    return NextResponse.json(
      {
        ok: false,
        error:
          "Document signing is not configured. CLOUDINARY_API_SECRET and NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME must both be set.",
      },
      { status: 503 }
    );
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 });
  }

  /*
   * Only the three evidence slots are accepted, by name. A caller cannot ask for
   * "any public id" and use this endpoint as a signing oracle for arbitrary
   * assets.
   */
  const slots = ["ghanaCardFront", "ghanaCardBack", "passportPhoto", "faceScanVideo"] as const;
  const documents: Record<string, { view: string; download: string }> = {};
  const unavailable: string[] = [];

  for (const slot of slots) {
    const value = body[slot];
    if (value === undefined || value === null || value === "") continue;

    const urls = buildAccessUrls(value);
    if (!urls) {
      // Present in the record but not signable: wrong cloud, wrong folder, or an
      // older public asset. Reported so the panel can say so honestly.
      unavailable.push(slot);
      continue;
    }
    documents[slot] = { view: urls.view, download: urls.download };
  }

  return NextResponse.json(
    {
      ok: true,
      documents,
      unavailable,
      expiresInSeconds: VIEW_TTL_SECONDS,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
