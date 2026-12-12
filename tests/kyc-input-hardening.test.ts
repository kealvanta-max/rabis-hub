import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { issueChallenge, verifyCaptcha, captchaConfigured, captchaMessage } from "@/lib/captcha";
import { checkName, checkEmail, checkPhone, checkText } from "@/lib/signup-fields";
import { checkChallenge, stagingRefs, validateSet, type Challenge, type StagedEvidence } from "@/lib/kyc-intake";
import { EVIDENCE } from "@/lib/evidence";

const SECRET = "test-secret-value-that-is-long-enough-to-be-plausible";

beforeEach(() => {
  vi.stubEnv("CAPTCHA_SECRET", SECRET);
  vi.stubEnv("NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME", "test-cloud");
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
    // No field may *be* the answer. (A substring test on the whole JSON would
    // also flag random digits in the nonce or timestamp, which proves nothing.)
    const [a, b] = challenge.question.split(" + ").map(Number);
    for (const value of Object.values(payload)) {
      expect(String(value)).not.toBe(String(a + b));
    }

    // The answer is hashed; the addends are shown to the member.
    expect(payload.answer).not.toBe(String(a + b));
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

describe("one-time staged evidence", () => {
  const uid = "applicant-1";
  const now = Date.now();
  const hex = (n: number) => n.toString(16).padStart(32, "0");
  const urlFor = (n: number, kind: "image" | "video" = "image") =>
    `https://res.cloudinary.com/test-cloud/${kind}/authenticated/rabis-kyc/${hex(n)}.${kind === "video" ? "webm" : "jpg"}`;
  const sha = (n: number) => n.toString(16).padStart(64, "a");
  const recording = {
    prompt: "Hold up 3 fingers beside your face, then nod slowly.",
    container: "webm" as const,
    durationMs: 5000,
    faceFrames: 4,
    sampled: 6,
    motion: true,
    selfieHash: sha(2),
    clipHash: sha(4),
    comparison: "inconclusive" as const,
  };
  const build = () => {
    const stages: Array<StagedEvidence | undefined> = [
      { uid, slot: "front", url: urlFor(1), sha256: sha(1), expiresAt: now + 60_000 },
      { uid, slot: "back", url: urlFor(2), sha256: sha(2), expiresAt: now + 60_000 },
      { uid, slot: "selfie", url: urlFor(3), sha256: sha(3), expiresAt: now + 60_000 },
      { uid, slot: "video", url: urlFor(4, "video"), sha256: sha(4), expiresAt: now + 60_000, recording: { ...recording, selfieHash: sha(3) } },
    ];
    const body = Object.fromEntries(
      ["front", "back", "selfie", "video"].map((slot, index) => [EVIDENCE[slot as keyof typeof EVIDENCE], (stages[index] as StagedEvidence).url])
    );
    return { stages, body };
  };

  it("accepts a consistent set and binds each file to its slot", () => {
    const { stages, body } = build();
    const result = validateSet(stages, uid, body, now);
    expect(result.front.url).toBe(urlFor(1));
    expect(result.video.recording?.prompt).toContain("fingers");
  });

  it("refuses a file moved to another slot", () => {
    const { stages, body } = build();
    body[EVIDENCE.front] = urlFor(2);
    expect(() => validateSet(stages, uid, body, now)).toThrow();
  });

  it("refuses a file that belongs to another applicant", () => {
    const { stages, body } = build();
    stages[0] = { ...(stages[0] as StagedEvidence), uid: "someone-else" };
    expect(() => validateSet(stages, uid, body, now)).toThrow();
  });

  it("refuses expired uploads", () => {
    const { stages, body } = build();
    stages[1] = { ...(stages[1] as StagedEvidence), expiresAt: now - 1 };
    expect(() => validateSet(stages, uid, body, now)).toThrow();
  });

  it("refuses the same bytes used for two slots", () => {
    const { stages, body } = build();
    stages[2] = { ...(stages[2] as StagedEvidence), sha256: sha(1) };
    expect(() => validateSet(stages, uid, body, now)).toThrow();
  });

  it("refuses a recording whose analysis does not chain to these files", () => {
    const { stages, body } = build();
    const broken = { ...(stages[3] as StagedEvidence) };
    broken.recording = { ...recording, selfieHash: sha(9), clipHash: sha(4) };
    stages[3] = broken;
    expect(() => validateSet(stages, uid, body, now)).toThrow();

    const still = { ...(stages[3] as StagedEvidence) };
    still.recording = { ...recording, selfieHash: sha(3), motion: false };
    stages[3] = still;
    expect(() => validateSet(stages, uid, body, now)).toThrow();

    const noFace = { ...(stages[3] as StagedEvidence) };
    noFace.recording = { ...recording, selfieHash: sha(3), faceFrames: 0 };
    stages[3] = noFace;
    expect(() => validateSet(stages, uid, body, now)).toThrow();
  });

  it("refuses the documentsDeferred shortcut outright", () => {
    const { body } = build();
    const fakeDb = { doc: (path: string) => ({ path }) } as never;
    expect(() => stagingRefs(fakeDb, { ...body, documentsDeferred: true })).toThrow();
  });
});

describe("recording challenges", () => {
  const now = Date.now();
  const challenge = (id: string, issuedAt: number): Challenge => ({
    id,
    issuedAt,
    prompt: "Hold up 3 fingers beside your face, then nod slowly.",
    selfie: "https://res.cloudinary.com/test-cloud/image/authenticated/rabis-kyc/aa.jpg",
    selfieHash: "a".repeat(64),
  });

  it("accepts its own fresh id exactly once", () => {
    const mine = challenge("c1", now - 5000);
    expect(checkChallenge(mine, "c1", now).id).toBe("c1");
  });

  it("refuses another challenge's id, a missing one, or a stale one", () => {
    const mine = challenge("c1", now - 5000);
    expect(() => checkChallenge(mine, "c2", now)).toThrow();
    expect(() => checkChallenge(undefined, "c1", now)).toThrow();
    expect(() => checkChallenge(mine, "c1", now - 4000)).toThrow(); // answered before it was issued
    expect(() => checkChallenge(challenge("c1", now - 10 * 60_000), "c1", now)).toThrow(); // expired
    expect(() => checkChallenge(challenge("c1", now), "c1", now)).toThrow(); // too fast to be human
  });
});
