import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("private evidence must never be rendered from its stored URL", () => {
  /*
   * Phase 4 made evidence `type: authenticated`. Every place that used to render
   * the stored URL directly now shows a broken image instead of the document.
   * The member upload screen was the worst of these: she photographs her Ghana
   * Card and is immediately shown a broken preview.
   */
  it("the member upload preview exchanges the URL for a signed one", () => {
    const upload = read("src/components/ui/image-upload.tsx");
    expect(upload).toContain("/api/evidence/preview");
    // The raw stored value must never be fed straight to the image element.
    expect(upload).not.toMatch(/<BlurUpImage\s+src=\{value\}/);
    expect(upload).toContain("src={previewUrl}");
  });

  it("the preview endpoint only signs our own KYC folder", () => {
    const route = read("src/app/api/evidence/preview/route.ts");
    expect(route).toContain("publicIdFromUrl");
    expect(route).toContain("buildAccessUrls");
    // Signed-in callers may only preview files carrying their own uid.
    expect(route).toContain("ref.publicId.includes(actor.uid)");
  });

  it("the admin modal signs instead of using the stored URL", () => {
    const modal = read("src/components/admin/user-detail-modal.tsx");
    expect(modal).toContain("/api/admin/evidence");
    expect(modal).not.toContain("src={user.passportPhoto}");
    expect(modal).not.toContain("src={user.faceScanVideo}");
    expect(modal).toContain("signed.faceScanVideo?.view");
  });

  it("the admin evidence route is admin-gated", () => {
    const route = read("src/app/api/admin/evidence/route.ts");
    expect(route).toContain("if (!actor.admin)");
    expect(route).toContain("status: 403");
  });
});
