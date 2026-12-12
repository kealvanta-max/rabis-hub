import { NextResponse } from "next/server";
import { issueChallenge } from "@/lib/captcha";
import { subjectFor } from "@/lib/kyc-intake";
import { errorResponse, RequestError } from "@/lib/request-body";
import { clientKey, rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Issue the signup arithmetic puzzle.
 *
 * The token is bound to the capture device (the signup runs before the account
 * exists), not to a session, and the submission consumes its nonce exactly
 * once. Simple arithmetic is a speed bump against naive scripts; the durable
 * budgets and one-use evidence hashes are the real controls.
 */
export async function POST(request: Request) {
  try {
    if (!(await rateLimit(clientKey(request, "captcha"), 60, 60)).success) {
      throw new RequestError(429, "rate-limited", "Please wait a minute before trying again.", 60);
    }
    const device = (request.headers.get("x-rabis-device") || "").trim().slice(0, 64);
    if (!device) throw new RequestError(400, "device-required", "Reload the page and try again.");
    const subject = subjectFor(null, request, device);
    const challenge = issueChallenge(Date.now(), subject.uid);
    if (!challenge) {
      throw new RequestError(503, "captcha-unavailable", "The security question is not available right now. Try again shortly.");
    }
    return NextResponse.json(
      { token: challenge.token, question: challenge.question },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    return errorResponse(error);
  }
}
