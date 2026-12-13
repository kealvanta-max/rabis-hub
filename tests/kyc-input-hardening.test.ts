import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { issueChallenge, verifyCaptcha, captchaConfigured, captchaMessage } from "@/lib/captcha";
import { checkName, checkEmail, checkPhone, checkText } from "@/lib/signup-fields";
import { sealLiveness, verifyLiveness, livenessConfigured } from "@/lib/video-evidence";

const SECRET = "test-secret-value-that-is-long-enough-to-be-plausible";

beforeEach(() => {
  vi.stubEnv("CAPTCHA_SECRET", SECRET);
  vi.stubEnv("LIVENESS_SECRET", SECRET);
  vi.stubEnv("FIREBASE_SERVICE_ACCOUNT_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/* ------------------------------------------------------------------ */

describe("server-side captcha", () => {
  it("accepts the right answer and refuses the wrong one", () => {
    const challenge = issueChallenge();
    expect(challenge).not.toBeNull();

    const [a, b] = challenge!.question.split(" + ").map(Number);
    expect(verifyCaptcha(challenge!.token, String(a + b)).ok).toBe(true);
    expect(verifyCaptcha(challenge!.token, String(a + b + 1)).ok).toBe(false);
    expect(verifyCaptcha(challenge!.token, "")).toEqual({ ok: false, reason: "malformed" });
  });

  it("does not put the answer in the token where it can be read", () => {
    const challenge = issueChallenge()!;
    const decoded = Buffer.from(challenge.token.split(".")[0], "base64url").toString("utf8");
    const payload = JSON.parse(decoded) as Record<string, unknown>;

    // The sum must not be recoverable from the token, or a bot could solve it
    // straight out of the network tab.
    expect(payload).not.toHaveProperty("sum");

    const [a, b] = challenge.question.split(" + ").map(Number);
    // The two addends are sent for display, which is fine; the answer is hashed.
    expect(payload.answer).not.toBe(String(a + b));

    /*
     * Searching the whole serialised token for the digits of the sum looked
     * like a stronger check and was actually a coin flip: the payload carries an
     * `iat` millisecond timestamp and a 22 character nonce, so a two digit
     * string turns up in them about 44% of the time. It also searched the
     * addends, which are deliberately in the token, so "7 + 9" tripped its own
     * check. The claim worth pinning is narrower and true: no field holds the
     * answer, and the only numeric fields are the two addends.
     */
    const numericFields = Object.entries(payload)
      .filter(([, value]) => typeof value === "number")
      .map(([key]) => key)
      .sort();
    expect(numericFields).toEqual(["a", "b", "iat"]);
    expect(typeof payload.answer).toBe("string");
    expect(payload.answer).not.toBe(String(a + b));
    // Everything except the timestamp and the two addends must be opaque.
    expect(payload).not.toHaveProperty("question");
    expect(payload).not.toHaveProperty("expected");
  });

  it("refuses a token someone edited", () => {
    const challenge = issueChallenge()!;
    const [a, b] = challenge.question.split(" + ").map(Number);
    const [payload] = challenge.token.split(".");
    // Point the token at a forged payload with a tampered signature.
    expect(verifyCaptcha(`${payload}.deadbeef`, String(a + b)).ok).toBe(false);
    expect(verifyCaptcha("not-a-token", "5").ok).toBe(false);
  });

  it("refuses a token after it has expired", () => {
    const issued = Date.now() - 16 * 60 * 1000;
    const challenge = issueChallenge(issued)!;
    const [a, b] = challenge.question.split(" + ").map(Number);
    const result = verifyCaptcha(challenge!.token, String(a + b));
    expect(result).toEqual({ ok: false, reason: "expired" });
  });

  it("fails closed when no secret is configured", () => {
    vi.stubEnv("CAPTCHA_SECRET", "");
    expect(captchaConfigured()).toBe(false);
    expect(issueChallenge()).toBeNull();
    // Crucially: verification refuses rather than accepts.
    expect(verifyCaptcha("anything", "anything")).toEqual({ ok: false, reason: "unavailable" });
    expect(captchaMessage("unavailable")).toContain("could not check");
  });

  it("does not echo the member's answer back in the message", () => {
    const message = captchaMessage("wrong");
    expect(message).not.toContain("42");
    expect(message.length).toBeGreaterThan(10);
  });
});

/* ------------------------------------------------------------------ */

describe("strict field checks", () => {
  it("accepts real Ghanaian names, including Twi and accent forms", () => {
    for (const name of ["Ama Serwaa", "Kwabena Osei-Bonsu", "N'Adjoa Mensah", "Kwame Nkrumah", "Yaa Asantewaa"]) {
      expect(checkName(name).ok).toBe(true);
    }
  });

  it("refuses markup, control characters and punctuation soup", () => {
    expect(checkName("<script>alert(1)</script>").ok).toBe(false);
    expect(checkName("Ama\nSerwaa").ok).toBe(false); // newline, header-injection shape
    expect(checkName("Ama\u0000Serwaa").ok).toBe(false);
    expect(checkName("123456").ok).toBe(false); // no letters
    expect(checkName("   ").ok).toBe(false);
    expect(checkName("A".repeat(81)).ok).toBe(false);
  });

  it("normalises a name rather than storing stray spacing", () => {
    const result = checkName("  Ama    Serwaa  ");
    expect(result.ok).toBe(true);
    expect(result.value).toBe("Ama Serwaa");
  });

  it("accepts ordinary emails and refuses abusive ones", () => {
    expect(checkEmail("ama@gmail.com").value).toBe("ama@gmail.com");
    expect(checkEmail("AMA@GMAIL.COM").value).toBe("ama@gmail.com");

    expect(checkEmail("no-at-sign").ok).toBe(false);
    expect(checkEmail("a@b").ok).toBe(false); // no dot in the domain
    expect(checkEmail("a@@b.com").ok).toBe(false);
    expect(checkEmail("ama@gmail.com\r\nBcc: evil@x.com").ok).toBe(false);
    expect(checkEmail("a..b@gmail.com").ok).toBe(false);
    expect(checkEmail(`${"a".repeat(250)}@gmail.com`).ok).toBe(false);
  });

  it("accepts the phone formats Ghanaians actually type, and one canonical form out", () => {
    for (const phone of ["0241234567", "024 123 4567", "+233241234567", "233241234567", "00233241234567"]) {
      const result = checkPhone(phone);
      expect(result.ok).toBe(true);
      expect(result.value).toBe("+233241234567");
    }
    expect(checkPhone("12345").ok).toBe(false);
    expect(checkPhone("+447700900123").ok).toBe(false); // not a Ghana mobile
    expect(checkPhone("+2332412345678").ok).toBe(false);
  });

  it("refuses control characters in free text", () => {
    expect(checkText("Accra\r\nBcc: x", "Location", 120).ok).toBe(false);
    expect(checkText("Accra", "Location", 120).value).toBe("Accra");
    expect(checkText("", "Location", 120).ok).toBe(true);
    expect(checkText("", "Plan", 40, true).ok).toBe(false);
  });
});

/* ------------------------------------------------------------------ */

describe("liveness proof", () => {
  const clip = "https://res.cloudinary.com/demo/video/upload/rabis-kyc/abc123.webm";

  it("round-trips a genuine proof for the clip it names", () => {
    const proof = sealLiveness({ clip, faceFrames: 42, smiled: true, blinked: true, iat: Date.now() })!;
    const result = verifyLiveness(proof, clip);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.claim.faceFrames).toBe(42);
  });

  it("refuses a proof used against a different clip", () => {
    const proof = sealLiveness({ clip, faceFrames: 42, smiled: true, blinked: true, iat: Date.now() })!;
    const other = "https://res.cloudinary.com/demo/video/upload/rabis-kyc/other.webm";
    expect(verifyLiveness(proof, other)).toEqual({ ok: false, reason: "mismatch" });
  });

  it("refuses a proof that claims no face was ever seen", () => {
    const proof = sealLiveness({ clip, faceFrames: 0, smiled: false, blinked: false, iat: Date.now() })!;
    expect(verifyLiveness(proof, clip)).toEqual({ ok: false, reason: "no-face" });
  });

  it("refuses a tampered proof", () => {
    const proof = sealLiveness({ clip, faceFrames: 42, smiled: true, blinked: true, iat: Date.now() })!;
    const [payload] = proof.split(".");
    expect(verifyLiveness(`${payload}.forged`, clip).ok).toBe(false);
    expect(verifyLiveness("", clip).ok).toBe(false);
    expect(verifyLiveness(undefined, clip).ok).toBe(false);
  });

  it("refuses a stale proof", () => {
    const proof = sealLiveness({
      clip,
      faceFrames: 42,
      smiled: true,
      blinked: true,
      iat: Date.now() - 31 * 60 * 1000,
    })!;
    expect(verifyLiveness(proof, clip)).toEqual({ ok: false, reason: "expired" });
  });

  it("fails closed without a secret", () => {
    vi.stubEnv("LIVENESS_SECRET", "");
    expect(livenessConfigured()).toBe(false);
    expect(sealLiveness({ clip, faceFrames: 1, smiled: true, blinked: true, iat: Date.now() })).toBeNull();
    expect(verifyLiveness("anything", clip)).toEqual({ ok: false, reason: "unavailable" });
  });
});
