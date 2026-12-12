import { NextResponse } from "next/server";

import { authenticateRequest } from "@/lib/server-auth";
import { fetchEvidence, publicIdFromUrl, signingConfigured } from "@/lib/cloudinary-signed";
import { adminFirestore } from "@/lib/server-firestore";
import { EVIDENCE, isSlot, kindOf } from "@/lib/evidence";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Prove that the private evidence pipeline actually opens the stored file.
 *
 * Signature formats are easy to get almost-right. This fetches the bytes the
 * way the review panel will fetch them — the signed server-side delivery path,
 * with the stored SHA-256 checked — and reports what really happened. Admin
 * only. `ok: true` means Rabi can open documents; anything else names the
 * failure instead of showing an empty tile.
 */
export async function POST(request: Request) {
  const actor = await authenticateRequest(request);
  if (!actor) return NextResponse.json({ ok: false, error: "Sign in required" }, { status: 401 });
  if (!actor.admin) return NextResponse.json({ ok: false, error: "Admin access required" }, { status: 403 });

  if (!signingConfigured()) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        summary: "Document storage is not configured. CLOUDINARY_API_SECRET and NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME must both be set before documents can be opened.",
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
  const slot = typeof body.slot === "string" && isSlot(body.slot) ? body.slot : null;
  const value = typeof body.url === "string" ? body.url : "";
  const ref = publicIdFromUrl(value);
  if (!uid || !slot || !ref) {
    return NextResponse.json(
      { ok: false, error: "That is not an evidence slot in this account's KYC folder." },
      { status: 400 }
    );
  }

  const started = Date.now();
  try {
    const db = await adminFirestore();
    const record = db ? await db.doc(`users/${uid}`).get() : null;
    const expectedHash = (record?.get("evidenceHashes") as Record<string, string> | undefined)?.[slot] ?? "";
    if (!/^[a-f0-9]{64}$/.test(expectedHash)) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachable: true,
          publicId: ref.publicId,
          summary: "That record has no stored hash for this slot, so the file cannot be integrity-checked.",
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }
    await fetchEvidence(value, kindOf(slot), expectedHash);
    return NextResponse.json(
      {
        ok: true,
        configured: true,
        reachable: true,
        publicId: ref.publicId,
        resourceType: ref.resourceType,
        status: 200,
        durationMs: Date.now() - started,
        summary: "Private delivery works: the server opened the file and its SHA-256 matched the record.",
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        reachable: false,
        publicId: ref.publicId,
        summary: "The stored file could not be opened or its bytes no longer match the record. Ask the applicant to upload again.",
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }
}
