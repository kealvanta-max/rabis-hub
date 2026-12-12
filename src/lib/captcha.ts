import crypto from "node:crypto";

/**
 * A CAPTCHA the server can actually check.
 *
 * The previous challenge was two random numbers rendered in React and compared in
 * React. Nothing reached the server, so a script that posted straight to
 * `/api/signup/submit` never met it at all — it only ever inconvenienced people
 * using the real page.
 *
 * This is the smallest version that is genuinely server-side:
 *
 *   1. The browser asks `/api/captcha/challenge` for a puzzle.
 *   2. The server invents two numbers, stores *only a hash* of the answer keyed
 *      by a nonce, and returns the nonce, the two numbers, and a signature.
 *   3. The browser sends `{ token, answer }` with the signup.
 *   4. The server checks the signature, spends the nonce, and compares hashes.
 *
 * Design notes that matter:
 *
 * - **Stateless.** The nonce is signed by us, so no database entry is needed just
 *   to hold a pending puzzle. There is nothing to clean up and nothing to leak.
 * - **Answer never travels in the token.** It is hashed with the nonce, so the
 *   token cannot be decoded into the answer by reading the browser's network tab
 *   and "solving" a puzzle the server already answered.
 * - Bound to the signed-in account. The submission transaction consumes the
 *   nonce. Simple arithmetic is not bot protection on its own.
 * - **Fails closed.** If the secret is missing, `issue` and `verify` both refuse
 *   rather than quietly accepting anything.
 */

const MAX_AGE_MS = 15 * 60 * 1000;

export interface CaptchaChallenge {
  token: string;
  question: string;
}

export interface CaptchaPayload {
  /** Milliseconds since epoch, spent to stop old tokens being replayed. */
  iat: number;
  /** Random, so two identical sums do not produce the same hash. */
  nonce: string;
  /** Hash of the correct answer. Never the answer itself. */
  answer: string;

}

function secret(): string | null {
  /*
   * Deliberately reused from the existing Firebase service account if the
   * dedicated variable is absent. It is already a high-entropy server-only
   * secret in every environment that works, so a deployment cannot silently
   * lose CAPTCHA protection by forgetting to set one more variable.
   *
   * It is never sent to the client and never logged.
   */
  const explicit = process.env.CAPTCHA_SECRET?.trim();
  if (explicit) return explicit;
  const fallback = process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim();
  return fallback ? crypto.createHmac("sha256", fallback).update("signup-captcha-v2").digest("hex") : null;
}

const answerHash = (nonce: string, answer: string, key: string) =>
  crypto.createHmac("sha256", key).update(`${nonce}:${answer}`).digest("base64url");

function sign(payload: string, key: string): string {
  return crypto.createHmac("sha256", key).update(payload).digest("base64url");
}

/** Constant-time compare that does not throw on length mismatch. */
function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Invent a puzzle. Returns null when the server has no secret, which callers
 * must treat as "refuse", never as "let them through".
 */
export function issueChallenge(now = Date.now(), uid = ""): (CaptchaChallenge & { payload: CaptchaPayload }) | null {
  const key = secret();
  if (!key) return null;

  // Small numbers so the puzzle is solvable in seconds; the security is in the
  // signature and single use, not in the arithmetic being hard.
  const a = crypto.randomInt(1, 10);
  const b = crypto.randomInt(1, 10);
  const nonce = crypto.randomBytes(16).toString("base64url");

  const payload: CaptchaPayload = {
    iat: now,
    nonce,
    answer: answerHash(nonce, String(a + b), key),
  };

  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const token = `${encoded}.${sign(`${uid}:${encoded}`, key)}`;

  return { token, question: `${a} + ${b}`, payload };
}

export type CaptchaResult =
  | { ok: true; nonce: string }
  | { ok: false; reason: "unavailable" | "malformed" | "expired" | "wrong" };

/** Check a token against the answer the caller supplied. */
export function verifyCaptcha(
  token: unknown,
  answer: unknown,
  now = Date.now(),
  uid = ""
): CaptchaResult {
  const key = secret();
  if (!key) return { ok: false, reason: "unavailable" };

  if (typeof token !== "string" || typeof answer !== "string") {
    return { ok: false, reason: "malformed" };
  }
  if (token.length > 2048 || answer.length > 12) {
    return { ok: false, reason: "malformed" };
  }
  if (answer.trim() === "") return { ok: false, reason: "malformed" };

  const dot = token.lastIndexOf(".");
  if (dot <= 0) return { ok: false, reason: "malformed" };

  const encoded = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!safeEqual(sign(`${uid}:${encoded}`, key), signature)) {
    return { ok: false, reason: "malformed" };
  }

  let payload: CaptchaPayload;
  try {
    payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as CaptchaPayload;
  } catch {
    return { ok: false, reason: "malformed" };
  }

  if (typeof payload?.iat !== "number" || !Number.isFinite(payload.iat)) {
    return { ok: false, reason: "malformed" };
  }
  if (typeof payload.nonce !== "string" || typeof payload.answer !== "string") {
    return { ok: false, reason: "malformed" };
  }

  // A clock ahead of us is as suspicious as one behind us.
  if (now - payload.iat > MAX_AGE_MS || payload.iat - now > 60_000) {
    return { ok: false, reason: "expired" };
  }

  if (!safeEqual(answerHash(payload.nonce, answer.trim(), key), payload.answer)) {
    return { ok: false, reason: "wrong" };
  }

  return { ok: true, nonce: payload.nonce };
}

/** Whether CAPTCHA can work in this deployment at all. */
export function captchaConfigured(): boolean {
  return secret() !== null;
}

/** Short, member-safe sentence for each failure. */
export function captchaMessage(reason: Exclude<CaptchaResult, { ok: true }>["reason"]): string {
  switch (reason) {
    case "expired":
      return "That security question has expired. Please reload the page and answer the new one.";
    case "unavailable":
      return "We could not check the security question just now. Please try again in a moment.";
    default:
      return "That answer to the security question was not right. Please try again.";
  }
}
