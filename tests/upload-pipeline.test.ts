import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Behaviour that only shows up in production, pinned so a future refactor cannot
 * quietly reintroduce the two bugs that cost Rabi a week: a signup upload that
 * demanded a login the member did not yet have, and a rate limit that punished
 * her for retrying a broken credential.
 */
function read(path: string): string {
  return readFileSync(join(process.cwd(), path), "utf8");
}

describe("upload route", () => {
  const route = read("src/app/api/upload/route.ts");

  it("never demands a token, because signup uploads precede the account", () => {
    expect(route).toContain("authenticateRequest(request)");
    expect(route).not.toMatch(/if \(!actor\)\s*\{?\s*return NextResponse\.json\(\{ error: "Sign in required" \}/);
    expect(route).toContain("upload:v3:ip:");
  });

  it("budgets enough attempts that retrying a broken key cannot lock a member out", () => {
    const anon = route.match(/upload:v3:ip:\$\{clientIp\(request\)\}`,\s*(\d+)/);
    expect(anon).not.toBeNull();
    expect(Number(anon?.[1])).toBeGreaterThanOrEqual(100);
  });

  it("clears the wall in seconds, not in an hour", () => {
    // Every window is a minute. An hourly quota is what locked the owner out for
    // the rest of the evening while she was testing her own signup.
    const windows = route.match(/rateLimit\(`upload:v3:[^`]+`,\s*\d+,\s*(\d+)\)/g) ?? [];
    expect(windows.length).toBe(3);
    for (const call of windows) {
      expect(call).toMatch(/,\s*60\)$/);
    }
  });

  it("counts the phone, not only the carrier NAT address it shares", () => {
    const device = route.match(/upload:v3:dev:\$\{device\}`,\s*(\d+),\s*(\d+)/);
    expect(device).not.toBeNull();
    // A whole signup is four uploads, so sixty an hour is retries and nothing else.
    expect(Number(device?.[1])).toBeGreaterThanOrEqual(40);
    expect(route).toContain("x-rabis-device");
  });

  it("never blocks the first upload of a member on a shared address", () => {
    // No hard wall may exist below a full signup plus retries.
    const pattern = /rateLimit\(`upload:[^`]+`,\s*(\d+)/g;
    const numbers: number[] = [];
    let found = pattern.exec(route);
    while (found) {
      numbers.push(Number(found[1]));
      found = pattern.exec(route);
    }
    expect(numbers.length).toBeGreaterThan(0);
    expect(Math.min(...numbers)).toBeGreaterThanOrEqual(40);
    expect(route).toContain("Retry-After");
  });

  it("signs only the parameters it sends, and sends no upload transformation", () => {
    // The SHA-1 helper lives in cloudinary-signed; the route signs every
    // parameter it sends with the API secret and nothing else.
    expect(route).toContain("sign(params, apiSecret)");
    expect(route).toContain("signature");
    expect(route).not.toContain('params.transformation');
  });
});

describe("storage self-test", () => {
  const route = read("src/app/api/upload/diagnose/route.ts");

  it("is restricted to an owner account", () => {
    expect(route).toContain("authenticateRequest(request)");
    expect(route).toContain("ADMIN_EMAILS");
    expect(route).toContain("403");
  });

  it("reports names and verdicts, never values", () => {
    expect(route).toContain("hasApiSecret");
    expect(route).toContain("apiSecretLength");
    expect(route).not.toMatch(/secret:\s*apiSecret/);
    expect(route).not.toMatch(/apiSecret\s*[:,]/);
  });

  it("proves both endpoints members upload to, not just photos", () => {
    expect(route).toContain('probe("image"');
    expect(route).toContain('probe("video"');
    expect(route).toContain("/${endpoint}/upload");
    expect(route).toContain("AUTH_FAILURE");
  });
});

describe("the browser tells the limiter who it is", () => {
  const client = read("src/lib/cloudinary.ts");
  const device = read("src/lib/device-id.ts");

  it("sends a device id with every upload", () => {
    expect(client).toContain("getDeviceId()");
    expect(client).toContain("x-rabis-device");
  });

  it("keeps the id stable and survives blocked storage", () => {
    expect(device).toContain("localStorage");
    expect(device).toContain("catch");
    expect(device).toContain("randomUUID");
  });

  it("retries a dropped connection with a smaller file, never a rejection", () => {
    expect(client).toContain("ATTEMPTS");
    expect(client).toMatch(/maxSide: 1024/);
    expect(client).toContain("isPermanent");
    expect(client).toContain('code === "cloudinary-rejected"');
  });

  it("fetches no extra chunk to find the signed-in member", () => {
    // A stale deploy used to 404 this dynamic import and lose the upload.
    expect(client).not.toContain('import("firebase/auth")');
    expect(client).toContain('from "@/lib/firebase"');
  });
});

describe("signup cannot be blocked by storage", () => {
  const page = read("src/app/auth/page.tsx");
  const modal = read("src/components/admin/user-detail-modal.tsx");

  it("offers the WhatsApp handover when an upload fails, without letting it replace the documents", () => {
    expect(page).toContain("onFailure");
    expect(page).toContain("sendDocsOnWhatsApp");
    // WhatsApp is help, not a bypass: every application carries its uploads.
    expect(page).not.toContain("documentsDeferred");
    expect(page).toContain("canStep3 = Boolean(documentsReady)");
  });

  it("tells the owner which members owe documents", () => {
    expect(modal).toContain("documentsDeferred");
    expect(modal).toContain("Documents promised on WhatsApp");
  });
});

describe("production can be asked which build it is, and what is broken", () => {
  const health = read("src/app/api/health/route.ts");
  const probe = read("src/lib/capability-probe.ts");

  it("reports the commit Vercel deployed", () => {
    expect(health).toContain("VERCEL_GIT_COMMIT_SHA");
    expect(health).toContain("const build =");
  });

  it("answers with the capability verdict, not with variable presence", () => {
    /*
     * "Are the variables non-empty" was never the question production asked.
     * Every variable was present the two times signup broke; one had a key that
     * did not parse and nothing said so. The public shape is now the verdict.
     */
    expect(health).toContain("probeCapabilities(");
    expect(health).toContain("overallState(");
    expect(health).toContain("signupWorks");
    expect(health).toContain("failing");
  });

  it("proves storage by writing and reading a scratch document", () => {
    expect(probe).toContain("_health-probe");
    expect(probe).toContain(".set(");
    expect(probe).toContain(".delete()");
    // A read alone would have passed while the write path was broken.
    expect(probe).toContain("ref.set(");
  });

  it("asks Cloudinary directly instead of trusting the variables", () => {
    expect(probe).toContain("api.cloudinary.com");
    expect(probe).toContain("/ping");
  });

  it("keeps the detail away from anonymous callers", () => {
    expect(health).toContain("if (!actor?.admin)");
  });
});

describe("vendor assets fail soft", () => {
  const script = read("scripts/vendor-kyc-assets.mjs");

  it("never fails an install when a package is missing", () => {
    expect(script).toContain("catch");
    expect(script).toContain("missing");
  });
});

describe("upload-time screening covers every image slot", () => {
  const route = readFileSync(new URL("../src/app/api/upload/route.ts", import.meta.url), "utf8");

  it("screens any image, not just the one labelled selfie", () => {
    /*
     * `purpose` is client-declared, so gating on it let a script upload a dog as
     * `purpose: "document"` and skip screening. A refused photo should not be
     * written to storage at all.
     *
     * Since the manual-review pivot the screening is deterministic and local, so
     * the assertion follows `purpose` into that check rather than into the AI
     * provider call it used to make.
     */
    expect(route).toMatch(/if \(kind === "image"\) \{/);
    expect(route).toContain('judgeUploadedImage(buffered, slot === "selfie" ? "selfie" : "document")');
  });

  it("screens BEFORE anything reaches Cloudinary", () => {
    /*
     * This used to assert the opposite — that a refused file was uploaded and
     * then deleted. That order is a free-tier drain: Cloudinary bills the upload
     * when it happens, so every fake card a script posted cost real quota and the
     * delete call only tidied up afterwards.
     *
     * The assertion is on order, not presence, because "screening happens" was
     * already true and was not the problem.
     */
    /*
     * Look for the *upload* call specifically. The first `api.cloudinary.com`
     * string in the file is inside `destroyCloudinaryAsset`, which is a different
     * concern and sits near the top by design.
     */
    const screenAt = route.indexOf('judgeUploadedImage(buffered, slot === "selfie"');
    const uploadAt = route.indexOf("kind === \"video\" ? \"video\" : \"image\"}/upload");

    expect(screenAt).toBeGreaterThan(-1);
    expect(uploadAt).toBeGreaterThan(-1);
    expect(screenAt, "screening must run before the upload call").toBeLessThan(uploadAt);
  });

  it("does not delete-after-upload as its rejection strategy", () => {
    /*
     * A residual destroy call on the refusal path would mean a file still reached
     * storage. It is allowed to exist for orphan cleanup, but not inside the
     * rejection branches.
     */
    const rejectBranch = route.slice(
      route.indexOf("kyc-screening-rejected"),
      route.indexOf("const body = new FormData();")
    );
    expect(rejectBranch).not.toContain("destroyCloudinaryAsset(");
  });

  it("asks a card question for a document slot", () => {
    // A card photo has no human face, so the subject gate must not run on it.
    expect(route).toContain('"document"');
  });
});

describe("a compromised client cannot talk its way past the server", () => {
  const route = readFileSync(new URL("../src/app/api/upload/route.ts", import.meta.url), "utf8");
  /*
   * These are the bypasses that actually worked against a production build.
   * Everything here assumes the browser is hostile: no JavaScript from the app
   * runs, the attacker posts straight to /api/upload with curl.
   */

  it("never lets the client's mime type override the bytes", () => {
    /*
     * `sniffFileKind(head) ?? kindFromMime(file.type)` read as defensive
     * fallback and was a hole: the sniffer returns null for "not an image", and
     * `??` fell through to the sender's own claim. Text posted with
     * `type: image/jpeg` reached storage.
     */
    /*
     * Assert on code with comments stripped: this file's own explanation quotes
     * the old expression, and a naive grep matches the comment describing the
     * bug rather than the bug.
     */
    const code = route
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|\s)\/\/[^\n]*/g, " ");
    expect(code).toContain("sniffFileKind(head)");
    expect(code).not.toContain("kindFromMime");
  });

  it("refuses bytes it cannot decode instead of skipping screening", () => {
    /*
     * `if (!grid) return { state: "ok" }` meant any undecodable payload — a
     * truncated JPEG, a corrupt file, an unsupported format — bypassed the face
     * check completely. The check failed open.
     */
    expect(route).not.toContain('if (!grid) return { state: "ok"');
    expect(route).toContain('reasons: ["undecodable-image"]');
  });

  it("runs the face model on the original bytes, server side", () => {
    // Not a browser call, not a client claim: detection happens here.
    expect(route).toContain("detectFaces(");
    expect(route).toContain("judgeSelfieWithDetection(");
  });

  it("screens before anything is written to storage", () => {
    const screen = route.indexOf("judgeUploadedImage(");
    const upload = route.indexOf("/upload`");
    expect(screen).toBeGreaterThan(-1);
    expect(screen).toBeLessThan(upload);
  });
});
