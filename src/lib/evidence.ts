/** UI, submission and reviewer use exactly the same four slots. */
export const EVIDENCE = {
  front: "ghanaCardFront",
  back: "ghanaCardBack",
  selfie: "passportPhoto",
  video: "faceScanVideo",
} as const;
export type Slot = keyof typeof EVIDENCE;
export const SLOTS = Object.keys(EVIDENCE) as Slot[];
export function isSlot(value: unknown): value is Slot {
  return typeof value === "string" && Object.hasOwn(EVIDENCE, value);
}
export const kindOf = (slot: Slot) => slot === "video" ? "video" : "image";
export const REVIEW_CHECKS = {
  frontBackInspected: "I checked both sides of the card, the expiry date and the applicant's details.",
  numberMatched: "The printed number and the strip on the back belong to the same card.",
  selfieMatched: "The card portrait, selfie and person in the video look like the same person.",
  livenessReviewed: "I watched the recording and saw the requested actions, not a still image or a replay.",
} as const;
export type ReviewChecklist = Partial<Record<keyof typeof REVIEW_CHECKS, boolean>>;
export type ReviewReceipts = Partial<Record<Slot, string>>;
export const POLICY_VERSION = "kyc-review-2";
export const CLIP_SECONDS = 5;
export type Similarity = "similar" | "different" | "inconclusive";
export interface RecordingCheck {
  prompt: string;
  container: "mp4" | "webm";
  durationMs: number;
  faceFrames: number;
  sampled: number;
  motion: boolean;
  selfieHash: string;
  clipHash: string;
  comparison: Similarity;
}
