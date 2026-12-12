import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildServerFetchUrl,
  publicIdFromUrl,
  signAdminLink,
  signingConfigured,
  verifyAdminLink,
  VIEW_TTL_SECONDS,
} from "@/lib/cloudinary-signed";

const CLOUD = "doxcv1qkm";
const SECRET = "test-api-secret";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME", CLOUD);
  vi.stubEnv("CLOUDINARY_API_SECRET", SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("reading a public id back out of a stored URL", () => {
  it("handles every shape a record may hold", () => {
    const cases = [
      // Written before this change: public upload URL.
      `https://res.cloudinary.com/${CLOUD}/image/upload/rabis-kyc/front.jpg`,
      // Written after: authenticated.
      `https://res.cloudinary.com/${CLOUD}/image/authenticated/rabis-kyc/front.jpg`,
      // With a version segment.
      `https://res.cloudinary.com/${CLOUD}/image/upload/v1750000000/rabis-kyc/front.jpg`,
      // With a delivery signature already in the path.
      `https://res.cloudinary.com/${CLOUD}/video/upload/s--AbCdEf123456--/rabis-kyc/clip.webm`,
      // A bare public id.
      "rabis-kyc/front.jpg",
    ];
    for (const value of cases) {
      expect(publicIdFromUrl(value)?.publicId, value).toBe("rabis-kyc/front.jpg".replace("front.jpg", value.includes("clip") ? "clip.webm" : "front.jpg"));
    }
  });

  it("identifies video assets so the right resource type is signed", () => {
    expect(publicIdFromUrl(`https://res.cloudinary.com/${CLOUD}/video/upload/rabis-kyc/clip.webm`)?.resourceType).toBe("video");
    expect(publicIdFromUrl(`https://res.cloudinary.com/${CLOUD}/image/upload/rabis-kyc/front.jpg`)?.resourceType).toBe("image");
    expect(publicIdFromUrl("rabis-kyc/clip.mp4")?.resourceType).toBe("video");
  });

  it("refuses anything that is not ours", () => {
    expect(publicIdFromUrl(`https://res.cloudinary.com/OTHER/image/upload/rabis-kyc/front.jpg`)).toBeNull();
    expect(publicIdFromUrl(`https://evil.example.com/${CLOUD}/image/upload/rabis-kyc/front.jpg`)).toBeNull();
    expect(publicIdFromUrl(`https://res.cloudinary.com/${CLOUD}/image/upload/other-folder/front.jpg`)).toBeNull();
    expect(publicIdFromUrl("http://res.cloudinary.com/x")).toBeNull();
    expect(publicIdFromUrl("")).toBeNull();
    expect(publicIdFromUrl(null)).toBeNull();
    expect(publicIdFromUrl("javascript:alert(1)")).toBeNull();
  });
});


describe("private server-side delivery", () => {
  it("signs the delivery path exactly as Cloudinary documents it", () => {
    /*
     * Authenticated delivery signs `resource_type/type/version/public_id` with
     * the API secret and puts the first EIGHT base64url characters of the
     * SHA-1 digest into the path. It carries no expiry of its own — which is
     * why the signed URL must never leave this server and the reviewer only
     * ever sees our own short-lived proxy links.
     */
    const url = buildServerFetchUrl({ publicId: "rabis-kyc/front.jpg", resourceType: "image" });
    expect(url).not.toBeNull();
    expect(url).toContain("/image/authenticated/");
    expect(url).not.toContain("upload/");
    const match = /\/s--([\w-]{8})--\//.exec(url!);
    expect(match).not.toBeNull();
    const expected = crypto.createHash("sha1").update("rabis-kyc/front.jpg" + SECRET).digest("base64url").slice(0, 8);
    expect(match![1]).toBe(expected);
  });

  it("changes the signature when the public id changes", () => {
    const a = buildServerFetchUrl({ publicId: "rabis-kyc/a.jpg", resourceType: "image" })!;
    const b = buildServerFetchUrl({ publicId: "rabis-kyc/b.jpg", resourceType: "image" })!;
    expect(a).not.toBe(b);
  });

  it("fails closed when the secret or cloud name is missing", () => {
    vi.unstubAllEnvs();
    vi.stubEnv("NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME", CLOUD);
    expect(buildServerFetchUrl({ publicId: "rabis-kyc/front.jpg", resourceType: "image" })).toBeNull();
    vi.stubEnv("CLOUDINARY_API_SECRET", SECRET);
    vi.unstubAllEnvs();
    vi.stubEnv("CLOUDINARY_API_SECRET", SECRET);
    expect(buildServerFetchUrl({ publicId: "rabis-kyc/front.jpg", resourceType: "image" })).toBeNull();
    expect(signingConfigured()).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME", CLOUD);
    expect(signingConfigured()).toBe(true);
  });

  it("refuses to sign anything outside the KYC folder", () => {
    expect(buildServerFetchUrl({ publicId: "hackers/other.jpg", resourceType: "image" })).toBeNull();
    expect(buildServerFetchUrl({ publicId: "rabis-kyc/../etc/passwd", resourceType: "image" })).toBeNull();
  });
});

describe("admin evidence links", () => {
  const uid = "user-123";
  const exp = Math.floor(Date.now() / 1000) + 300;

  it("binds the member, the slot and the expiry", () => {
    const signature = signAdminLink(uid, "front", exp);
    expect(verifyAdminLink(uid, "front", exp, signature)).toBe(true);
    // A different member, slot or expiry invalidates it.
    expect(verifyAdminLink("user-456", "front", exp, signature)).toBe(false);
    expect(verifyAdminLink(uid, "back", exp, signature)).toBe(false);
    expect(verifyAdminLink(uid, "front", exp + 60, signature)).toBe(false);
  });

  it("expires within five minutes", () => {
    expect(VIEW_TTL_SECONDS).toBeLessThanOrEqual(600);
    const signature = signAdminLink(uid, "selfie", exp);
    const later = (exp + 1) * 1000 + 6000;
    expect(verifyAdminLink(uid, "selfie", exp, signature, later)).toBe(false);
  });

  it("rejects tampered and malformed signatures", () => {
    expect(verifyAdminLink(uid, "front", exp, "short")).toBe(false);
    expect(verifyAdminLink(uid, "front", exp, null)).toBe(false);
    const signature = signAdminLink(uid, "front", exp);
    const tampered = (signature[0] === "A" ? "B" : "A") + signature.slice(1);
    expect(verifyAdminLink(uid, "front", exp, tampered)).toBe(false);
  });
});

describe("uploads are private", () => {
  const uploadRoute = readFileSync(new URL("../src/app/api/upload/route.ts", import.meta.url), "utf8");
  const submitRoute = readFileSync(new URL("../src/app/api/signup/submit/route.ts", import.meta.url), "utf8");

  it("the upload request carries type=authenticated inside the signed params", () => {
    expect(uploadRoute).toContain('type: "authenticated"');
    // No unsigned preset path may remain: it let anyone post to our folder.
    expect(uploadRoute).not.toContain("upload_preset");
    expect(uploadRoute).toContain("sign(params, apiSecret)");
  });

  it("the submit route fetches evidence only through the hash-checking helper", () => {
    expect(submitRoute).toContain("fetchEvidence(");
    expect(submitRoute).not.toContain("hashEvidence(");
    // No raw URL from the request body is ever used as a fetch target.
    expect(submitRoute).not.toMatch(/fetch\((front|back|selfie|video)/);
  });

  it("admin evidence files stream through an auth-checked proxy", () => {
    const fileRoute = readFileSync(new URL("../src/app/api/admin/evidence/file/route.ts", import.meta.url), "utf8");
    expect(fileRoute).toContain("authenticateRequest(request)");
    expect(fileRoute).toContain("verifyAdminLink");
    expect(fileRoute).toContain("fetchEvidence(");
    expect(fileRoute).toContain("no-store");
  });
});
