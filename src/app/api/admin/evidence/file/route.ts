import { NextResponse } from "next/server";

import { authenticateRequest } from "@/lib/server-auth";
import { fetchEvidence, publicIdFromUrl, verifyAdminLink } from "@/lib/cloudinary-signed";
import { EVIDENCE, isSlot, kindOf } from "@/lib/evidence";
import { adminFirestore } from "@/lib/server-firestore";
import { errorResponse, RequestError } from "@/lib/request-body";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Stream one evidence file to an authenticated admin.
 *
 * The bytes never touch a public URL, a redirect or an image cache. The link
 * itself is short-lived and slot-bound (see `signAdminLink`); on top of that
 * this route re-checks the caller is an admin and verifies the stored SHA-256
 * before streaming, so nothing can be substituted between record and screen.
 */
export async function GET(request: Request) {
  try {
    const actor = await authenticateRequest(request);
    if (!actor?.admin) throw new RequestError(403, "admin-required", "Admin access required.");

    const limit = await rateLimit(`admin:evidence-file:${actor.uid}`, 240, 60);
    if (!limit.success) throw new RequestError(429, "rate-limited", "Too many document requests. Wait a moment.", 60);

    const url = new URL(request.url);
    const uid = (url.searchParams.get("uid") ?? "").slice(0, 128);
    const slotParam = url.searchParams.get("slot") ?? "";
    const exp = Number(url.searchParams.get("exp") ?? 0);
    const signature = url.searchParams.get("sig") ?? "";
    const asDownload = url.searchParams.get("download") === "1";
    if (!uid || !isSlot(slotParam) || !verifyAdminLink(uid, slotParam, exp, signature)) {
      throw new RequestError(403, "link-expired", "That document link has expired. Close the panel and open it again.");
    }
    const slot = slotParam;
    const field = EVIDENCE[slot];

    const db = await adminFirestore();
    if (!db) throw new RequestError(503, "storage-unavailable", "The evidence service is unavailable.");
    const record = await db.doc(`users/${uid}`).get();
    const storedUrl = record.get(field);
    const expectedHash = (record.get("evidenceHashes") as Record<string, string> | undefined)?.[slot] ?? "";
    const ref = publicIdFromUrl(storedUrl);
    if (!ref || !/^[a-f0-9]{64}$/.test(expectedHash)) {
      throw new RequestError(404, "not-found", "No stored file for that slot.");
    }
    const bytes = await fetchEvidence(storedUrl, kindOf(slot), expectedHash);
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        "Content-Type": kindOf(slot) === "video" ? "video/webm" : "image/jpeg",
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `${asDownload ? "attachment" : "inline"}; filename="${slot}-${uid.slice(0, 8)}"`,
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
