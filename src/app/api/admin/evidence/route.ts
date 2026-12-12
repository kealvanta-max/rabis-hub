import { NextResponse } from "next/server";

import { authenticateRequest } from "@/lib/server-auth";
import { publicIdFromUrl, signAdminLink, signingConfigured, VIEW_TTL_SECONDS } from "@/lib/cloudinary-signed";
import { EVIDENCE, isSlot } from "@/lib/evidence";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Issue short-lived, slot-bound links for one member's evidence.
 *
 * Admin only. The browser never sees the stored URL: it asks for this member's
 * documents and gets back links into our own streaming proxy that expire in
 * five minutes, cannot be edited into anyone else's file, and still require an
 * admin session when opened. The stored URLs themselves never leave the server.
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
    return NextResponse.json(
      {
        ok: false,
        error: "Document storage is not configured. CLOUDINARY_API_SECRET and NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME must both be set.",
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

  const uid = typeof body.uid === "string" ? body.uid.slice(0, 128) : "";
  if (!uid) return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 });

  const exp = Math.floor(Date.now() / 1000) + VIEW_TTL_SECONDS;
  const documents: Record<string, { view: string; download: string }> = {};
  const unavailable: string[] = [];

  for (const [slot, field] of Object.entries(EVIDENCE)) {
    if (!isSlot(slot)) continue;
    const value = body[field];
    if (value === undefined || value === null || value === "") continue;
    if (!publicIdFromUrl(value)) {
      unavailable.push(field);
      continue;
    }
    const signature = signAdminLink(uid, slot, exp);
    const link = `/api/admin/evidence/file?uid=${encodeURIComponent(uid)}&slot=${slot}&exp=${exp}&sig=${signature}`;
    documents[field] = { view: link, download: `${link}&download=1` };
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
