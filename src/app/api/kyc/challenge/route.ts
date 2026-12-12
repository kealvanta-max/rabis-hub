import { NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/server-auth";
import { intakeDb, requireApplicant, reserveAttempt, subjectFor, type Applicant } from "@/lib/kyc-intake";
import { readJson, errorResponse, RequestError } from "@/lib/request-body";
import { clientKey, rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Issue the recording instructions for the liveness clip.
 *
 * The prompt is random and travels with the recording into the application:
 * the clip must show those exact actions, and the browser can no longer invent
 * its own observations afterwards. The challenge is bound to the applicant (or
 * the anonymous device that captured the selfie), single use, and expires in
 * minutes.
 */
export async function POST(request: Request) {
  try {
    if (!(await rateLimit(clientKey(request, "kyc:challenge"), 60, 60)).success) {
      throw new RequestError(429, "rate-limited", "Please wait a minute before trying again.", 60);
    }
    const actor = await authenticateRequest(request);
    const device = (request.headers.get("x-rabis-device") || "").trim().slice(0, 64);
    if (!actor && !device) throw new RequestError(400, "device-required", "Reload the page and try again.");
    if (actor) requireApplicant(actor);
    const applicant: Applicant = subjectFor(actor, request, device);
    const body = await readJson(request, 1024);
    if (typeof body.selfie !== "string") throw new RequestError(400, "selfie-required", "Take a selfie first.");
    const challenge = await reserveAttempt(await intakeDb(), applicant, { type: "challenges", selfie: body.selfie });
    return NextResponse.json(
      { id: challenge?.id, prompt: challenge?.prompt },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) { return errorResponse(error); }
}
