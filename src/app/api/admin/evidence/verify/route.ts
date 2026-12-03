import { NextResponse } from "next/server";

import { authenticateRequest } from "@/lib/server-auth";
import { buildAccessUrls, publicIdFromUrl, signingConfigured } from "@/lib/cloudinary-signed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Prove that a signed link actually opens, against the live Cloudinary account.
 *
 * Why this exists
 * ---------------
 * Signature formats are easy to get almost-right. A token that is internally
 * consistent but rejected by Cloudinary looks perfect in a unit test and shows
 * Rabi an empty tile in production, with no clue why. There is no way to know
 * from reading the code: it depends on the account's security settings and on
 * the exact parameter set Cloudinary expects.
 *
 * So the product checks itself. Given one stored evidence URL, this fetches the
 * signed view link and reports the real HTTP status, plus the first part of the
 * response when it is not a 200. Admin only.
 *
 * `ok: true` means Rabi can open documents. `status: 401` means the signature is
 * not accepted and the signing scheme needs revisiting before anyone relies on
 * it. Either way the answer comes from Cloudinary, not from this codebase.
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
        summary:
          "Signing is not configured. CLOUDINARY_API_SECRET and NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME must both be set before documents can be opened.",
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

  const value = typeof body.url === "string" ? body.url : "";
  const ref = publicIdFromUrl(value);
  if (!ref) {
    return NextResponse.json(
      { ok: false, error: "That is not an evidence URL in this account's KYC folder." },
      { status: 400 }
    );
  }

  const urls = buildAccessUrls(value);
  if (!urls) {
    return NextResponse.json({ ok: false, error: "Could not sign that asset." }, { status: 500 });
  }

  const started = Date.now();
  let status = 0;
  let detail = "";
  let contentType = "";

  try {
    const response = await fetch(urls.view, {
      method: "GET",
      cache: "no-store",
      // Only a prefix is read: the point is the status, not the document.
      headers: { Range: "bytes=0-63" },
      signal: AbortSignal.timeout(15_000),
    });
    status = response.status;
    contentType = response.headers.get("content-type") ?? "";
    if (!response.ok) {
      detail = (await response.text().catch(() => "")).slice(0, 300);
    }
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        reachable: false,
        publicId: ref.publicId,
        summary: `The server could not reach Cloudinary: ${(error as Error).message}`,
      },
      { status: 502 }
    );
  }

  const accepted = status === 200 || status === 206;

  return NextResponse.json(
    {
      ok: accepted,
      configured: true,
      reachable: true,
      publicId: ref.publicId,
      resourceType: ref.resourceType,
      status,
      contentType,
      durationMs: Date.now() - started,
      expiresAt: urls.expiresAt,
      summary: accepted
        ? "Signed access works: Cloudinary accepted the signature and returned the file."
        : status === 401 || status === 403
          ? `Cloudinary refused the signature (${status}). Documents cannot be opened until the signing scheme matches this account.`
          : status === 404
            ? "Cloudinary could not find that asset. It may have been deleted, or the public id is wrong."
            : `Cloudinary answered ${status}.`,
      ...(detail ? { detail } : {}),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
