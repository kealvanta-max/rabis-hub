import { NextResponse } from "next/server";

import { issueChallenge, captchaConfigured } from "@/lib/captcha";
import { rateLimit, clientKey } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Hand the browser a puzzle the server will later check.
 *
 * The answer is hashed here and never leaves; the token is signed, so the server
 * can verify it later without storing anything. Rate-limited because inventing
 * puzzles costs CPU and a script could otherwise farm them.
 */
export async function GET(request: Request) {
  const limit = await rateLimit(clientKey(request, "captcha:challenge"), 30, 60);
  if (!limit.success) {
    return NextResponse.json(
      { ok: false, error: "Too many challenges. Please wait a moment." },
      { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil((limit.resetAt - Date.now()) / 1000))) } }
    );
  }

  if (!captchaConfigured()) {
    /*
     * No secret means we cannot sign or verify. Say so plainly: the signup route
     * will refuse rather than pretend the check happened.
     */
    return NextResponse.json(
      { ok: false, error: "The security question is not configured on this server." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const challenge = issueChallenge();
  if (!challenge) {
    return NextResponse.json({ ok: false, error: "Could not issue a challenge." }, { status: 503 });
  }

  return NextResponse.json(
    { ok: true, token: challenge.token, question: challenge.question },
    { headers: { "Cache-Control": "no-store" } }
  );
}
