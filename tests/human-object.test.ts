import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { classifySubject } from "@/lib/human-object";

/**
 * The independent object cross-check, run against the fixture that fooled the
 * face detector. This is a real model run (CenterNet + the tfjs wasm kernels
 * vendored in public/kyc/tfjs), so it is allowed to be slow.
 */
describe("object cross-check", () => {
  it("sees the dog fixture as an animal, and a real face as a person", async () => {
    const dog = new Uint8Array(readFileSync(new URL("../tests/fixtures/non-faces/dog-selfie.jpg", import.meta.url)));
    const dogEvidence = await classifySubject(dog);
    expect(dogEvidence.ok).toBe(true);
    expect(dogEvidence.animalDominant).toBe(true);
    expect(["dog", "cat", "bear", "horse", "sheep", "cow"]).toContain(dogEvidence.animalClass);

    const face = new Uint8Array(readFileSync(new URL("../tests/fixtures/faces/real-dark-skin-1.jpg", import.meta.url)));
    const faceEvidence = await classifySubject(face);
    expect(faceEvidence.ok).toBe(true);
    expect(faceEvidence.animalDominant).toBe(false);
  }, 60_000);
});
