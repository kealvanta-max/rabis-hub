import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { FieldValue, type Transaction } from "firebase-admin/firestore";
import { rateLimit, type RateLimitResult } from "@/lib/rate-limit";
import { authenticateRequest } from "@/lib/server-auth";
import {
  explainCloudinaryError,
  MAX_UPLOAD_BYTES,
  sniffFileKind,
  UPLOAD_FOLDER,
  type FileKind,
} from "@/lib/file-kind";
import {
  centralFaceBox,
  decodeToGrid,
  imageGeometry,
  judgeCardPhoto,
  judgeSelfiePhoto,
  judgeSelfieWithDetection,
} from "@/lib/kyc-deterministic";
import { detectFaces } from "@/lib/kyc-face-server";
import { decodeRgba } from "@/lib/kyc-deterministic";
import { classifySubject } from "@/lib/human-object";
import { probeVideo } from "@/lib/video-evidence";
import {
  analyzeRecording,
  MAX_RECORDING_MS,
  MIN_RECORDING_MS,
} from "@/lib/video-analysis";
import { fileDigest, removeStagedFile, sign } from "@/lib/cloudinary-signed";
import {
  intakeDb,
  reserveAttempt,
  STAGE_TTL,
  subjectFor,
} from "@/lib/kyc-intake";
import { kindOf, type Slot, type RecordingCheck } from "@/lib/evidence";
import { readBytes, errorResponse } from "@/lib/request-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * This route does more work than any other in the app, on every photo:
 *
 *   decode (jpeg-js)         ~90ms
 *   face detector, cold       1.4s     (wasm init + two models + landmarks)
 *   face detector, warm      ~0.3s
 *   object cross-check        ~0.5s    (selfie slot only)
 *   video frame analysis      3-30s    (recording slot only, FFmpeg wasm)
 *   Cloudinary upload         unknown, on mobile data
 *
 * Without this export the function is capped at the plan's default (10s on
 * Hobby). Naming a budget larger than every internal timeout is what makes
 * those timeouts meaningful.
 */
export const maxDuration = 60;

/** The four evidence slots, with the client strings the form sends. */
const PURPOSES = ["ghana-card-front", "ghana-card-back", "selfie", "face-scan"] as const;
type Purpose = (typeof PURPOSES)[number];

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") || "";
  const first = forwarded.split(",")[0]?.trim();
  return first || request.headers.get("x-real-ip") || "unknown";
}

/**
 * Judge one freshly uploaded image without asking a model anything.
 *
 * The selfie slot asks "is the middle of this frame a person", using skin chroma
 * on a 32x32 render of the file Cloudinary just stored. The card slots ask "is
 * this a flat, landscape card with printing on it" using the header geometry and
 * the same render.
 *
 * A positive detection of something wrong is final. An inability to judge is
 * not, and falls through to Rabi's queue with the reason recorded.
 */
async function judgeUploadedImage(
  bytes: Buffer,
  purpose: "selfie" | "document"
): Promise<{ state: "rejected" | "ok"; reasons: string[]; note?: string; face?: number | null }> {
  /*
   * Decoded here from the bytes we already hold. Asking Cloudinary to render a
   * 32x32 PNG was a silent hole: any failure of that one request made the grid
   * null, and a null grid returned "ok" — so an unreadable check quietly became
   * an accepted photo. Decoding in-process removes the failure mode entirely.
   */
  const grid = await decodeToGrid(new Uint8Array(bytes));
  if (!grid) {
    return {
      state: "rejected",
      reasons: ["undecodable-image"],
      note: "The photo could not be read. Ask the member to take it again with the camera.",
    };
  }

  const box = centralFaceBox();

  if (purpose === "selfie") {
    const colour = judgeSelfiePhoto(grid, box);
    const raster = await decodeRgba(new Uint8Array(bytes));
    const detection = raster
      ? await detectFaces(raster.pixels, raster.width, raster.height)
      : { human: false, score: 0, boxes: [], status: "unavailable" as const };
    const verdict = judgeSelfieWithDetection(colour, detection);

    if (detection.status === "detected") {
      console.info("[upload] selfie face detected", { score: Number(detection.score.toFixed(3)) });
    } else if (detection.status === "unavailable") {
      console.warn("[upload] face model unavailable, falling back to colour screen", {
        detail: detection.detail,
      });
    }

    if (verdict.status === "fail") {
      return { state: "rejected", reasons: verdict.reasons.map((reason) => `selfie:${reason}`) };
    }
    if (verdict.status === "inconclusive") {
      return {
        state: "ok",
        reasons: verdict.reasons.map((reason) => `selfie:${reason}`),
        note: "automated-screening-could-not-confirm-a-face-please-look-yourself",
      };
    }
    return { state: "ok", reasons: [] };
  }

  const geometry = imageGeometry(bytes) ?? null;
  const verdict = judgeCardPhoto({ geometry, grid, box });
  if (verdict.status === "fail") {
    return { state: "rejected", reasons: verdict.reasons.map((reason) => `card:${reason}`) };
  }
  if (verdict.status === "inconclusive") {
    return {
      state: "ok",
      reasons: verdict.reasons.map((reason) => `card:${reason}`),
      note: "automated-screening-could-not-confirm-a-card-please-look-yourself",
    };
  }
  return { state: "ok", reasons: [] };
}

/** A member-facing sentence for a deterministic refusal. */
function deterministicMessage(reasons: string[]): string {
  const joined = reasons.join(" ");
  if (joined.includes("no-human-skin") || joined.includes("face-region")) {
    return "That photo does not show a person's face. Take the selfie live, with the camera, facing the lens in good light. Photos of a document, a screen, a wall or an object cannot be used.";
  }
  if (joined.includes("animal") || joined.includes("not-a-person")) {
    return "That photo shows an animal or an object, not a person. Take a fresh selfie of yourself with the camera.";
  }
  if (joined.includes("card-not-landscape") || joined.includes("card-not-card-shaped")) {
    return "That does not look like a photograph of a card. Lay your Ghana Card flat, fill the frame with it, and photograph it the wide way round.";
  }
  if (joined.includes("card-not-flat") || joined.includes("card-no-printed-content")) {
    return "We could not see a card in that photo. Fill the frame with the whole card, flat and in focus.";
  }
  return "We could not accept that photo. Please take it again with the camera, in good light.";
}

export async function POST(request: Request) {
  /*
   * Signup uploads happen BEFORE the account exists: a new member photographs
   * their Ghana Card on step three and only gets a Firebase user when they press
   * finish. Anonymous uploads are therefore allowed, but every one of them is
   * bound to a device-scoped subject in `kycStaging`, is single-use, expires in
   * an hour, and is paid for with the tight budget in `kyc-intake`. The final
   * submission — which requires a verified account — claims the files and can
   * only claim files its owner (or its own anonymous device) staged.
   */
  const actor = await authenticateRequest(request);

  const budgets: RateLimitResult[] = [];
  if (actor) {
    budgets.push(await rateLimit(`upload:v3:uid:${actor.uid}`, 60, 60));
  } else {
    const device = (request.headers.get("x-rabis-device") || "").trim().slice(0, 64);
    if (device) budgets.push(await rateLimit(`upload:v3:dev:${device}`, 60, 60));
    budgets.push(await rateLimit(`upload:v3:ip:${clientIp(request)}`, 600, 60));
  }

  /*
   * A degraded shared limiter does NOT stop a member uploading. The in-process
   * counter is still a real per-instance cap and enough to stop one script
   * draining Cloudinary. Logged so the condition is visible instead of silent.
   */
  if (budgets.some((entry) => entry.degraded) && budgets.length > 0) {
    console.warn("[upload] shared rate limiter is degraded; using the per-instance counter. Uploads continue.");
  }

  const exhausted = budgets.find((entry) => !entry.success);
  if (exhausted) {
    const retryAfter = Math.max(1, Math.ceil((exhausted.resetAt - Date.now()) / 1000));
    return NextResponse.json(
      {
        message: "That was a lot of tries at once. Wait a few seconds and tap again.",
        error: "That was a lot of tries at once. Wait a few seconds and tap again, or send your documents to Rabi on WhatsApp.",
        code: "rate-limited",
        retryAfter,
      },
      { status: 429, headers: { "Retry-After": String(retryAfter) } }
    );
  }

  const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  /*
   * Signed uploads only. The unsigned preset fallback is gone: it let any
   * client post arbitrary bytes to the account with our folder name, and it
   * cost the same quota as real evidence.
   */
  if (!cloudName || !apiKey || !apiSecret) {
    console.error("[upload] Cloudinary signing is not configured (cloud name, API key or secret missing).");
    return NextResponse.json(
      { error: "Uploads are not configured yet. Please contact support.", code: "no-credentials", retryable: true },
      { status: 503 }
    );
  }

  /*
   * Bound the raw body BEFORE multipart parsing. `request.formData()` allocates
   * whatever arrives; a script streaming gigabytes would spend function memory
   * long before the 4 MB file check ran.
   */
  let raw: Buffer;
  try {
    raw = await readBytes(request, MAX_UPLOAD_BYTES + 196_608);
  } catch (error) {
    return errorResponse(error);
  }
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.startsWith("multipart/form-data")) {
    return NextResponse.json({ error: "Invalid upload" }, { status: 400 });
  }

  let file: FormDataEntryValue | null = null;
  let purpose: Purpose | null = null;
  let challengeId = "";
  try {
    const form = await new Request("https://local.invalid/upload", {
      method: "POST",
      headers: { "content-type": contentType },
      body: new Uint8Array(raw),
    }).formData();
    file = form.get("file");
    const requested = form.get("purpose");
    if (typeof requested === "string" && (PURPOSES as readonly string[]).includes(requested)) {
      purpose = requested as Purpose;
    }
    const challenge = form.get("challengeId");
    if (typeof challenge === "string") challengeId = challenge.slice(0, 128);
  } catch {
    return NextResponse.json({ error: "Invalid upload" }, { status: 400 });
  }

  if (!(file instanceof File) || !purpose) {
    return NextResponse.json({ error: "No file received, or the file's purpose is missing." }, { status: 400 });
  }
  if (file.size === 0) {
    return NextResponse.json({ error: "That file is empty. Pick the photo again." }, { status: 400 });
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      { error: `That file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 4 MB.` },
      { status: 413 }
    );
  }

  /*
   * Decide what the file is from its bytes, not from the label the phone put on
   * it, and then require the bytes to agree with the slot the form claims. A
   * script can no longer post a dog photo as a card, or a still as a recording.
   */
  const buffered = Buffer.from(await file.arrayBuffer());
  const head = new Uint8Array(buffered.subarray(0, 64));
  const kind: FileKind | null = sniffFileKind(head);
  const slot: Slot = purpose === "ghana-card-front" ? "front" : purpose === "ghana-card-back" ? "back" : purpose === "selfie" ? "selfie" : "video";

  if (!kind) {
    return NextResponse.json(
      { error: "That file is not a photo or a video. Pick a JPG, PNG, HEIC photo or a short clip." },
      { status: 415 }
    );
  }
  if (kind !== kindOf(slot)) {
    return NextResponse.json(
      { error: slot === "video" ? "The face check needs a short video recording." : "This needs to be a photo." },
      { status: 415 }
    );
  }

  const device = (request.headers.get("x-rabis-device") || "").trim().slice(0, 64);
  const applicant = subjectFor(actor, request, device);
  const sha256 = fileDigest(buffered);
  let recording: RecordingCheck | undefined;
  const notes: string[] = [];

  /*
   * Reserve BEFORE any expensive work. This is the durable budget: uploads per
   * hour, the daily cap, one-use file hashes and the single-use recording
   * challenge. A rejected attempt costs a slot, not an unbounded stream of log
   * documents or OCR runs.
   */
  const db = await intakeDb();
  let consumedChallenge: { prompt?: string; selfieHash?: string } | null = null;
  try {
    consumedChallenge = await reserveAttempt(db, applicant, {
      type: "uploads",
      slot,
      hash: sha256,
      ...(slot === "video" ? { challengeId } : {}),
    });
  } catch (error) {
    return errorResponse(error);
  }

  /*
   * SCREEN FIRST. UPLOAD SECOND.
   *
   * A refused file never leaves this function. Only files that survive
   * screening are ever sent to Cloudinary, so fake evidence cannot drain the
   * storage or transformation quota.
   */
  let screened: { state: "manual_review_required"; reasons: string[] } | null = null;

  if (kind === "image") {
    const deterministic = await judgeUploadedImage(buffered, slot === "selfie" ? "selfie" : "document");

    /* Independent second opinion for selfies: CenterNet says person vs dog. */
    if (slot === "selfie") {
      const objects = await classifySubject(buffered);
      if (objects.ok && objects.animalDominant) {
        console.info("[upload] selfie refused: animal dominant", {
          subject: applicant.anonymous ? "device" : "member",
          top: objects.animalClass,
        });
        return NextResponse.json(
          {
            error: "That photo shows an animal or an object, not a person. Take a fresh selfie of yourself with the camera.",
            code: "kyc-screening-rejected",
            screening: "rejected",
            reasons: [`selfie:animal-subject:${objects.animalClass ?? "unknown"}`],
          },
          { status: 422, headers: { "Cache-Control": "no-store" } }
        );
      }
      if (objects.ok) {
        notes.push(`object-crosscheck: person ${objects.personScore.toFixed(2)}, top class ${objects.topClass ?? "?"} ${objects.topScore.toFixed(2)}`);
      }
    }

    if (deterministic.state === "rejected") {
      console.info("[upload] refused before storage", { purpose, reasons: deterministic.reasons });
      return NextResponse.json(
        {
          error: deterministicMessage(deterministic.reasons),
          code: "kyc-screening-rejected",
          screening: "rejected",
          reasons: deterministic.reasons,
        },
        { status: 422, headers: { "Cache-Control": "no-store" } }
      );
    }
    const reasons = [...deterministic.reasons, ...notes];
    if (deterministic.note) reasons.push(deterministic.note);
    screened = { state: "manual_review_required", reasons };
  } else {
    /*
     * The recording is decoded and watched on the server before it is stored.
     * The container must be a real video of plausible length, the frames must
     * show a face moving through the requested actions, and the clip is tied to
     * the exact recording challenge issued for this applicant's staged selfie.
     */
    const probe = probeVideo(new Uint8Array(buffered));
    if (!probe || !probe.ok) {
      return NextResponse.json(
        {
          error: "That recording is not a video we can read. Please record the face check again with the camera.",
          code: "video-unreadable",
          retryable: true,
        },
        { status: 422, headers: { "Cache-Control": "no-store" } }
      );
    }
    const duration = probe.durationMs ?? 0;
    if (duration < MIN_RECORDING_MS || duration > MAX_RECORDING_MS) {
      return NextResponse.json(
        {
          error: `The recording must be between ${Math.round(MIN_RECORDING_MS / 1000)} and ${Math.round(MAX_RECORDING_MS / 1000)} seconds. Please record the face check again.`,
          code: duration < MIN_RECORDING_MS ? "video-too-short" : "video-too-long",
          retryable: true,
        },
        { status: 422, headers: { "Cache-Control": "no-store" } }
      );
    }

    /*
     * The reservation returned the challenge it just consumed. Its prompt is
     * what the recording must show; its selfie hash is the anchor that ties
     * this clip to the selfie staged for this device. Both travel with the
     * file into the application and are re-checked at submission.
     */
    const analysed = await analyzeRecording(new Uint8Array(buffered), {
      container: probe.container === "mp4" ? "mp4" : "webm",
      prompt: typeof consumedChallenge?.prompt === "string" ? consumedChallenge.prompt : "requested actions",
      selfieHash: typeof consumedChallenge?.selfieHash === "string" ? consumedChallenge.selfieHash : "",
    });
    if (!analysed.ok || !analysed.check) {
      return NextResponse.json(
        {
          error: analysed.message ?? "We could not check that recording. Please record the face check again.",
          code: "video-screening-rejected",
          retryable: true,
        },
        { status: 422, headers: { "Cache-Control": "no-store" } }
      );
    }
    recording = { ...analysed.check, durationMs: duration };
    if (recording.comparison === "different") {
      return NextResponse.json(
        {
          error: "That recording does not show the same person as your selfie. Please record the face check yourself, live.",
          code: "video-screening-rejected",
          retryable: true,
        },
        { status: 422, headers: { "Cache-Control": "no-store" } }
      );
    }
    notes.push(`video: ${recording.faceFrames}/${recording.sampled} frames with a face, ${recording.motion ? "motion" : "still"}`);
    screened = { state: "manual_review_required", reasons: notes };
  }

  /*
   * Upload to private, authenticated storage under a random name. The name IS
   * the staging id; the application can only be submitted with these exact
   * URLs, and each one can be claimed once.
   */
  const token = crypto.randomBytes(16).toString("hex");
  const params: Record<string, string> = {
    folder: UPLOAD_FOLDER,
    public_id: token,
    timestamp: String(Math.floor(Date.now() / 1000)),
    type: "authenticated",
  };
  const body = new FormData();
  body.append("file", file);
  for (const [key, value] of Object.entries(params)) body.append(key, value);
  body.append("api_key", apiKey);
  body.append("signature", sign(params, apiSecret));

  let secureUrl = "";
  try {
    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${cloudName}/${kind === "video" ? "video" : "image"}/upload`,
      { method: "POST", body, cache: "no-store", signal: AbortSignal.timeout(30_000) }
    );
    const data = (await response.json().catch(() => ({}))) as {
      secure_url?: string;
      error?: { message?: string };
    };
    if (!response.ok || !data.secure_url) {
      console.error(`[upload] Cloudinary rejected the ${kind} (${response.status})`);
      return NextResponse.json(
        { error: explainCloudinaryError(data.error?.message), code: "cloudinary-rejected", retryable: true },
        { status: 502 }
      );
    }
    secureUrl = data.secure_url;
  } catch {
    console.error("[upload] Cloudinary request failed");
    return NextResponse.json(
      { error: "We could not reach the file store. Check your connection and try again.", code: "cloudinary-unreachable", retryable: true },
      { status: 502 }
    );
  }

  /*
   * Stage the file: ownership, slot, hash and expiry, in one transaction with
   * the one-use hash lock. A racing duplicate of the same bytes is refused and
   * the second upload is destroyed.
   */
  const expiresAt = Date.now() + STAGE_TTL;
  try {
    await db.runTransaction(async (tx: Transaction) => {
      const lock = await tx.get(db.doc(`evidenceLocks/${sha256}`));
      if (lock.exists) throw new Error("evidence-reused");
      tx.set(db.doc(`evidenceLocks/${sha256}`), {
        uid: applicant.uid,
        slot,
        createdAt: FieldValue.serverTimestamp(),
      });
      tx.set(db.doc(`kycStaging/${token}`), {
        uid: applicant.uid,
        slot,
        url: secureUrl,
        sha256,
        expiresAt,
        ...(recording ? { recording } : {}),
        ...(notes.length ? { notes } : {}),
        createdAt: FieldValue.serverTimestamp(),
      });
    });
  } catch {
    await removeStagedFile(token, kind);
    return NextResponse.json(
      { error: "That file has already been used. Please take a new photo or record a new clip.", code: "evidence-reused", retryable: true },
      { status: 422, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    {
      secure_url: secureUrl,
      screening: screened?.state ?? "manual_review_required",
      reasons: screened?.reasons ?? [],
      expiresAt,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
