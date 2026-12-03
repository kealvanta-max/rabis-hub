import { NextResponse } from "next/server";

import { authenticateRequest } from "@/lib/server-auth";
import { deterministicEngineStatus, judgeSelfiePhoto, centralFaceBox } from "@/lib/kyc-deterministic";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * "Is the local screening layer actually working right now?"
 *
 * This used to prove the AI provider could look at a photo. That provider is
 * gone: since the manual-review pivot no identity document leaves this server,
 * so there is no remote call left to diagnose.
 *
 * What it still proves is the half that matters now — the deterministic checks
 * that decide whether an application is even worth Rabi's time:
 *
 *   - the OCR engine is present;
 *   - a blank grey square is refused for having no person in it.
 *
 * That second one is the guard against a bot uploading empty frames. If it ever
 * stops firing, Rabi's queue fills with junk, and the operator needs to see that
 * here rather than discover it in the queue.
 *
 * Admin only. Never echoes a secret and never stores an image.
 */
export async function GET(request: Request) {
  const actor = await authenticateRequest(request);
  if (!actor) return NextResponse.json({ ok: false, error: "Sign in required" }, { status: 401 });
  if (!actor.admin) return NextResponse.json({ ok: false, error: "Admin access required" }, { status: 403 });

  const engine = await deterministicEngineStatus();

  const greyGrid = {
    width: 32,
    height: 32,
    values: Array.from({ length: 32 * 32 }, () => [128, 128, 128] as [number, number, number]),
  };
  const greySelfie = judgeSelfiePhoto(greyGrid, centralFaceBox());

  /*
   * A blank square must be refused. If it is accepted, nothing is standing
   * between a script and Rabi's queue: that is reported as a failure even though
   * every dependency is present.
   */
  const refusedBlank = greySelfie.status === "fail";

  const summary = !engine.ocr
    ? "The OCR engine is not available, so Ghana Card numbers cannot be read automatically. Every card will need Rabi to read it by eye."
    : refusedBlank
      ? "Working. No third-party AI is used; a blank image is correctly refused by the local screen."
      : "A blank grey image was accepted by the local screen. Something is wrong with the face check: junk could reach Rabi's queue.";

  return NextResponse.json(
    {
      ok: engine.ocr && refusedBlank,
      aiUsed: false,
      summary,
      deterministic: {
        ocrEngine: engine.ocr ? "ready" : "unavailable",
        rejectedBlankSquare: refusedBlank,
        reasons: greySelfie.reasons,
      },
      checkedAt: new Date().toISOString(),
    },
    { status: engine.ocr && refusedBlank ? 200 : 502, headers: { "Cache-Control": "no-store" } }
  );
}
