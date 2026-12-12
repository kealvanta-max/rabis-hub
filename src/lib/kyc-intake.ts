import "server-only";
import crypto from "node:crypto";
import type { Firestore, Transaction } from "firebase-admin/firestore";
import type { ServerUser } from "@/lib/server-auth";
import { adminFirestore } from "@/lib/server-firestore";
import { stagingId } from "@/lib/cloudinary-signed";
import { EVIDENCE, SLOTS, kindOf, type Slot, type RecordingCheck } from "@/lib/evidence";
import { RequestError } from "@/lib/request-body";
import { clientIp } from "@/lib/rate-limit";

const HOUR = 3_600_000;
export const STAGE_TTL = HOUR;
const CHALLENGE_TTL = 3 * 60_000;
const LIMITS = { uploads: 20, challenges: 10, submits: 6 } as const;
export const dailyUploadLimit = () => {
  const configured = Number(process.env.KYC_DAILY_UPLOAD_LIMIT);
  return Number.isSafeInteger(configured) && configured > 0 ? configured : 240;
};
export const todayKey = () => new Date().toISOString().slice(0, 10);
export const emailKey = (address: string) => crypto.createHash("sha256").update(`intake:${address.trim().toLowerCase()}`).digest("hex");
export const invalidEvidence = () => new RequestError(422, "evidence-invalid", "Add both sides of your Ghana Card, a fresh selfie and the requested video. If your uploads expired, take them again.");
export const alreadyUsed = () => new RequestError(422, "evidence-reused", "Please take new photos and a new video. Each file can only be used once.");
const badChallenge = () => new RequestError(422, "recording-expired", "That recording request has expired. Start the camera again for new instructions.");

export interface StagedEvidence {
  uid: string;
  slot: Slot;
  url: string;
  sha256: string;
  expiresAt: number;
  recording?: RecordingCheck;
  notes?: string[];
}
export type EvidenceSet = Record<Slot, StagedEvidence>;
export interface Challenge {
  id: string;
  issuedAt: number;
  prompt: string;
  selfie: string;
  selfieHash: string;
}

type Attempt =
  | { type: "uploads"; slot: Slot; hash: string; challengeId?: string }
  | { type: "challenges"; selfie: string }
  | { type: "submits"; nonce: string };

export function requireApplicant(actor: ServerUser | null): asserts actor is ServerUser & { email: string } {
  if (!actor) throw new RequestError(401, "auth-required", "Sign in before applying.");
  if (!actor.email || !actor.emailVerified) throw new RequestError(403, "verify-email", "Confirm your email before sharing your documents.");
  if (actor.admin) throw new RequestError(403, "admin-account", "Please use a separate member account to apply.");
}

/**
 * Who is uploading right now.
 *
 * The signup flow photographs documents before the Firebase account exists
 * (see the long note in /api/upload), so an applicant is either the signed-in
 * member or a device-scoped anonymous subject. Anonymous subjects can only
 * stage the selfie and video; the documents and the final submission require
 * the verified account, and the final claim accepts anonymous staging only for
 * those two slots. Every anonymous stage is therefore still single-use,
 * expiring, and bound to one device key.
 */
export interface Applicant {
  uid: string;
  email: string;
  anonymous: boolean;
}

export function subjectFor(actor: ServerUser | null, request: Request, deviceId: string): Applicant {
  if (actor) return { uid: actor.uid, email: (actor.email ?? "").toLowerCase(), anonymous: false };
  const key = `${deviceId || "no-device"}|${clientIp(request)}`;
  return {
    uid: `device-${crypto.createHash("sha256").update(key).digest("hex").slice(0, 32)}`,
    email: "",
    anonymous: true,
  };
}

export async function intakeDb() {
  const db = await adminFirestore();
  if (!db) throw new RequestError(503, "storage-unavailable", "The application service is temporarily unavailable.");
  return db;
}

/** Re-checked in the final commit. A pause or block during screening also wins. */
export async function assertOpen(tx: Transaction, db: Firestore, uid: string, address: string) {
  const refs = [db.doc("securityControls/intake"), db.doc(`blockedAccounts/${uid}`), db.doc(`kycTraffic/${uid}`)];
  if (address) refs.push(db.doc(`blockedEmails/${emailKey(address)}`), db.doc(`users/${uid}`));
  const docs = await tx.getAll(...refs);
  const settings = docs[0];
  const blocked = docs[1];
  if (settings.get("paused") === true) throw new RequestError(503, "intake-paused", "Applications are paused. Please come back later or contact Rabi.");
  if (blocked.exists) throw new RequestError(403, "restricted", "Applications from this account are restricted. Contact Rabi for help.");
  if (address && docs[3]?.exists) throw new RequestError(403, "restricted", "Applications from this account are restricted. Contact Rabi for help.");
  if (address && docs[4]?.exists) throw new RequestError(409, "application-exists", "You already have an application. Open your dashboard to see it.");
}

export function recordingPrompt(): string {
  const fingers = crypto.randomInt(2, 6);
  const action = ["nod slowly", "turn your head to one side", "smile and tilt your head"][crypto.randomInt(3)];
  return `Hold up ${fingers} fingers beside your face, then ${action}.`;
}

export function checkChallenge(challenge: Challenge | undefined, id: unknown, now: number) {
  if (!challenge || typeof id !== "string" || id !== challenge.id || !Number.isSafeInteger(challenge.issuedAt) ||
      now - challenge.issuedAt < 2500 || now - challenge.issuedAt > CHALLENGE_TTL) throw badChallenge();
  return challenge;
}

/**
 * A durable budget even with no Redis. Reserve before OCR, video decoding or
 * contacting storage. Only verified users can create a counter. A rejected
 * attempt costs a slot, not an unbounded stream of log documents.
 */
export async function reserveAttempt(db: Firestore, actor: Applicant, attempt: Attempt) {
  const ref = db.doc(`kycTraffic/${actor.uid}`);
  return db.runTransaction(async (tx: Transaction) => {
    await assertOpen(tx, db, actor.uid, actor.email);
    const snapshot = await tx.get(ref);
    const now = Date.now();
    const old = snapshot.data() ?? {};
    const fresh = !old.windowAt || now >= old.windowAt + HOUR;
    const usage = fresh ? { uploads: 0, challenges: 0, submits: 0, windowAt: now } : old;
    if (usage[attempt.type] >= LIMITS[attempt.type]) {
      throw new RequestError(429, "attempt-limit", "Too many attempts. Take a break, or ask Rabi for help.", Math.max(1, Math.ceil((usage.windowAt + HOUR - now) / 1000)));
    }
    const patch: Record<string, unknown> = {
      ...usage, [attempt.type]: (usage[attempt.type] || 0) + 1, lastAt: now,
      emailKey: actor.email ? emailKey(actor.email) : "",
    };
    let challenge: Challenge | null = null;
    if (attempt.type === "challenges") {
      const id = stagingId(attempt.selfie, "image");
      if (!id) throw invalidEvidence();
      const selfie = (await tx.get(db.doc(`kycStaging/${id}`))).data() as StagedEvidence | undefined;
      if (!validStage(selfie, actor.uid, "selfie", attempt.selfie, now)) throw invalidEvidence();
      challenge = { id: crypto.randomUUID(), prompt: recordingPrompt(), issuedAt: now, selfie: selfie.url, selfieHash: selfie.sha256 };
      patch.challenge = challenge;
    } else if (attempt.type === "uploads") {
      if (attempt.slot === "video") {
        challenge = checkChallenge(old.challenge, attempt.challengeId, now);
        patch.challenge = null; // single use even if decoding fails
      }
      const budget = db.doc(`kycBudget/${todayKey()}`);
      const [daily, reused] = await tx.getAll(budget, db.doc(`evidenceLocks/${attempt.hash}`));
      if (reused.exists) throw alreadyUsed();
      const count = Number(daily.get("count") || 0);
      if (count >= dailyUploadLimit()) throw new RequestError(429, "daily-limit", "Today's upload limit has been reached. Please contact Rabi or try tomorrow.");
      tx.set(budget, { count: count + 1 });
    } else {
      // Retain nonce use across the hourly window boundary, not just in RAM.
      const recent = (old.used ?? []).filter((entry: { at: number }) => now - entry.at < 16 * 60_000);
      if (recent.some((entry: { nonce: string }) => entry.nonce === attempt.nonce)) {
        throw new RequestError(400, "captcha-failed", "Answer the new security question to try again.");
      }
      patch.used = [...recent, { nonce: attempt.nonce, at: now }];
    }
    tx.set(ref, patch);
    return challenge;
  });
}

export function validStage(stage: StagedEvidence | undefined, uid: string, slot: Slot, url: unknown, now: number): stage is StagedEvidence {
  return !!stage && stage.uid === uid && stage.slot === slot && stage.url === url &&
    !!stagingId(url, kindOf(slot)) && stage.expiresAt > now && /^[a-f0-9]{64}$/.test(stage.sha256);
}

export function validateSet(stages: Array<StagedEvidence | undefined>, uid: string, body: Record<string, unknown>, now = Date.now()): EvidenceSet {
  const result = {} as EvidenceSet;
  for (const [i, slot] of SLOTS.entries()) {
    const stage = stages[i];
    if (!validStage(stage, uid, slot, body[EVIDENCE[slot]], now)) throw invalidEvidence();
    result[slot] = stage;
  }
  if (new Set(SLOTS.map(slot => result[slot].sha256)).size !== SLOTS.length) throw alreadyUsed();
  const clip = result.video.recording;
  if (!clip || !clip.motion || clip.faceFrames < 2 || !clip.prompt ||
      clip.selfieHash !== result.selfie.sha256 || clip.clipHash !== result.video.sha256) throw invalidEvidence();
  return result;
}

/** No untrusted URL is ever fetched. Resolve ownership and slot first. */
export function stagingRefs(db: Firestore, body: Record<string, unknown>) {
  if (body.documentsDeferred === true) throw invalidEvidence();
  // Documents are always required now. A promise on WhatsApp is not evidence.
  const ids = SLOTS.map(slot => stagingId(body[EVIDENCE[slot]], kindOf(slot)));
  if (ids.some(id => !id) || new Set(ids).size !== SLOTS.length) throw invalidEvidence();
  return ids.map(id => db.doc(`kycStaging/${id}`));
}
