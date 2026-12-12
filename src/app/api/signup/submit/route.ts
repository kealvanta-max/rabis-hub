import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { FieldValue, type Transaction } from "firebase-admin/firestore";
import { UPLOAD_FOLDER } from "@/lib/file-kind";
import { authenticateRequest } from "@/lib/server-auth";
import { adminFirestore } from "@/lib/server-firestore";
import { screenDeterministically, readCardIdentity } from "@/lib/kyc-deterministic";
import { checkName, checkEmail, checkPhone, checkText } from "@/lib/signup-fields";
import { verifyCaptcha, captchaMessage } from "@/lib/captcha";
import { probeVideo, summarizeRecording } from "@/lib/video-evidence";
import { fetchEvidence } from "@/lib/cloudinary-signed";
import {
  EVIDENCE, POLICY_VERSION, SLOTS, kindOf,
  type RecordingCheck,
} from "@/lib/evidence";
import {
  intakeDb, reserveAttempt, stagingRefs, subjectFor, validateSet,
  type EvidenceSet as EvidenceSlots, type StagedEvidence,
} from "@/lib/kyc-intake";
import { RequestError } from "@/lib/request-body";
import { createAlertInTransaction, deliverAlert } from "@/lib/admin-alerts";
import { checkIdentityAgainstCard } from "@/lib/kyc-identity-check";
import { assessCardRisk, type CardRiskAssessment } from "@/lib/kyc-fraud-signals";
import { dHashFromGrid, hashDistance, SAME_IMAGE_DISTANCE } from "@/lib/perceptual-hash";
import { decodeToGrid } from "@/lib/kyc-deterministic";
import { validateGhanaCardFormat } from "@/lib/ghana-card";
import { digitsOf } from "@/lib/mrz";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Leave room for bounded Cloudinary hashing and the 25s worker timeout. If the
// worker cold-starts or exceeds that bound, signup still persists for review.
export const maxDuration = 60;

const MAX_TEXT = 500;
const CLOUDINARY_HOST = "res.cloudinary.com";

function boundedText(value: unknown, max = MAX_TEXT): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length <= max ? text : null;
}

function evidenceUrl(value: unknown, required = false): string | null {
  if (value === "" && !required) return "";
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    const cloud = (process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || "").trim();
    if (!cloud || url.protocol !== "https:" || url.hostname !== CLOUDINARY_HOST) return null;
    if (!url.pathname.startsWith(`/${cloud}/`) || !url.pathname.includes(`/${UPLOAD_FOLDER}/`)) return null;
    return url.toString();
  } catch {
    return null;
  }
}


/** A digest, plus the bytes themselves when the caller needs to parse them. */
interface EvidenceDigest {
  sha256: string;
  mime: string;
  bytes: number;
  base64?: string;
}

/**
 * A sentence a member can act on when the deterministic checks refuse them.
 *
 * Written separately from the AI copy because the causes are different: an MRZ
 * checksum is about the physical card, not about lighting.
 */
function deterministicRejectionMessage(reasons: string[]): string {
  const joined = reasons.join(" ");
  if (joined.includes("no-human-skin") || joined.includes("face-region")) {
    return "That selfie does not show your face. Take it live, with the camera, facing the lens in good light. Photos of a document, a screen, a wall or an object cannot be used.";
  }
  if (joined.includes("mrz-checksum-failed") || joined.includes("no-machine-readable-zone")) {
    return "We could not confirm the strip on the back of your Ghana Card. Photograph the back of your own card, flat, filling the frame, with no glare over the strip.";
  }
  if (joined.includes("typed-pin-does-not-match-mrz")) {
    return "The card number you typed does not match the card in your photos. Check the number and use your own card.";
  }
  if (joined.includes("card-not-landscape") || joined.includes("card-not-card-shaped")) {
    return "That does not look like a photograph of a card. Lay your Ghana Card flat, fill the frame, and photograph it the wide way round.";
  }
  return "We could not accept those photos. Please take them again with the camera, in good light.";
}

/**
 * Submit a signup through the trusted server boundary. Browser-provided KYC
 * results and reasons are deliberately ignored. Every application begins in
 * manual review because browser OCR, MRZ parsing and image heuristics are not
 * authoritative identity verification.
 */
export async function POST(request: Request) {
  const actor = await authenticateRequest(request);
  if (!actor) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const submitLimit = await rateLimit(`signup:submit:${actor.uid}`, 3, 3600);
  if (!submitLimit.success) return NextResponse.json({ error: "Too many signup screening attempts. Please wait or contact Rabi for help." }, { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil((submitLimit.resetAt - Date.now()) / 1000))) } });

  let body: Record<string, unknown>;
  try {
    body = await request.json() as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid signup payload" }, { status: 400 });
  }

  /*
   * Field validation happens here, on the server, and nowhere else counts.
   *
   * `boundedText` only capped length, so a caller posting straight to this
   * endpoint could put control characters, markup or punctuation soup into the
   * fields Rabi reads. Firestore is not injectable in the SQL sense — a name is
   * a string whatever it contains — but a queue of unreadable names is its own
   * kind of denial of service, and a newline in a header-bound field is how
   * header injection starts. These checks are strict and never echo input back.
   */
  const nameCheck = checkName(body.name, "Full name", 80);
  if (!nameCheck.ok) {
    return NextResponse.json({ error: nameCheck.message, code: "invalid-field", field: "name" }, { status: 400 });
  }
  const emailCheck = checkEmail(body.email);
  if (!emailCheck.ok) {
    return NextResponse.json({ error: emailCheck.message, code: "invalid-field", field: "email" }, { status: 400 });
  }
  const phoneCheck = checkPhone(body.phone);
  if (!phoneCheck.ok) {
    return NextResponse.json({ error: phoneCheck.message, code: "invalid-field", field: "phone" }, { status: 400 });
  }
  const planCheck = checkText(body.plan, "Plan", 40, true);
  if (!planCheck.ok) {
    return NextResponse.json({ error: planCheck.message, code: "invalid-field", field: "plan" }, { status: 400 });
  }
  const locationCheck = checkText(body.location, "Location", 120);
  if (!locationCheck.ok) {
    return NextResponse.json({ error: locationCheck.message, code: "invalid-field", field: "location" }, { status: 400 });
  }

  const name = nameCheck.value as string;
  const email = emailCheck.value as string;
  const phone = phoneCheck.value as string;
  const plan = planCheck.value as string;
  const location = locationCheck.value ?? "";

  /*
   * The CAPTCHA is checked here, not in React.
   *
   * The old challenge was two numbers compared in the browser, so a script that
   * posted straight to this endpoint never met it. This one is signed by the
   * server, single use, and answered before anything is written.
   */
  const captcha = verifyCaptcha(
    body.captchaToken,
    body.captchaAnswer,
    Date.now(),
    // The puzzle was issued to the capture device before the account existed.
    subjectFor(null, request, (request.headers.get("x-rabis-device") || "").trim().slice(0, 64)).uid
  );
  if (!captcha.ok) {
    return NextResponse.json(
      { error: captchaMessage(captcha.reason), code: "captcha-failed", reason: captcha.reason },
      { status: captcha.reason === "unavailable" ? 503 : 400 }
    );
  }
  /*
   * The card number is no longer typed by the member.
   *
   * It is read from the machine-readable zone on the back of the card further
   * down. A caller may still send one (an older build of the app does), and it is
   * used only as corroboration — never as the thing the card is checked against,
   * because comparing a card to itself proves nothing.
   */
  const suppliedCardNumber = boundedText(body.ghanaCardNumber, 24) ?? "";
  let cardNumber = suppliedCardNumber;
  /** The nine digits printed in the card's own machine-readable zone. */
  let mrzCardNumber = "";
  /*
   * The legal name is collected on step one now, so the card can be compared
   * against something the applicant wrote before they ever saw it.
   */
  const typedIdentity = {
    firstName: boundedText(body.firstName, 80) ?? "",
    lastName: boundedText(body.lastName, 80) ?? "",
    previousNames: boundedText(body.previousNames, 120) ?? "",
    otherNames: boundedText(body.otherNames, 120) ?? "",
    dateOfBirth: boundedText(body.dateOfBirth, 10) ?? "",
    sex: boundedText(body.sex, 20) ?? "",
    nationality: boundedText(body.nationality, 40) ?? "",
    placeOfIssuance: boundedText(body.placeOfIssuance, 60) ?? "",
  };
  if (body.documentsDeferred === true) {
    /*
     * The "promise the documents on WhatsApp" bypass is closed. An application
     * without its four verified uploads is not an application; it is a queue
     * entry nobody can review, and it was how fake submissions avoided the
     * document checks entirely.
     */
    return NextResponse.json(
      {
        error: "Add both sides of your Ghana Card, a selfie and the face recording before submitting.",
        code: "evidence-required",
      },
      { status: 422, headers: { "Cache-Control": "no-store" } }
    );
  }
  const documentsDeferred = false;
  const front = evidenceUrl(body.ghanaCardFront, !documentsDeferred);
  const back = evidenceUrl(body.ghanaCardBack, !documentsDeferred);
  const selfie = evidenceUrl(body.passportPhoto, !documentsDeferred);
  const video = evidenceUrl(body.faceScanVideo ?? "");

  if (!name || !email || email.toLowerCase() !== (actor.email ?? "").toLowerCase() ||
      !phone || !plan || front === null || back === null || selfie === null || video === null ||
      typeof body.termsAccepted !== "boolean" || body.termsAccepted !== true) {
    return NextResponse.json({ error: "Signup details or document references are invalid" }, { status: 400 });
  }

  /*
   * Gate 0: the location rule, enforced on the trusted side.
   *
   * The browser hides the manual area box until three detections have failed,
   * but a browser is not a policy engine. A caller posting straight to this
   * endpoint could send `locationSource: "manual"` with no attempts at all,
   * which is the exact bypass the UI was supposed to close. The server now
   * requires the same evidence the UI requires, and marks anything it cannot
   * corroborate for review rather than silently accepting a typed address.
   */
  const LOCATION_ATTEMPT_LIMIT = 3;
  const rawAttempts = body.locationAttempts;
  const locationAttempts =
    typeof rawAttempts === "number" && Number.isFinite(rawAttempts)
      ? Math.max(0, Math.min(Math.floor(rawAttempts), 99))
      : 0;
  const locationSource = ["gps", "network", "manual", "unknown"].includes(String(body.locationSource))
    ? (String(body.locationSource) as "gps" | "network" | "manual" | "unknown")
    : "unknown";
  const typedLocation = locationSource === "manual" || locationSource === "unknown";
  if (typedLocation && !location && locationSource === "manual") {
    return NextResponse.json({ error: "Add your area before continuing." }, { status: 400 });
  }
  if (typedLocation && locationAttempts < LOCATION_ATTEMPT_LIMIT) {
    return NextResponse.json(
      {
        error:
          "We could not confirm that location detection failed three times, so your typed area cannot be accepted. Tap Detect My Location and try again, or contact Rabi.",
        code: "location-attempts-required",
        attemptsRequired: LOCATION_ATTEMPT_LIMIT,
      },
      { status: 422, headers: { "Cache-Control": "no-store" } }
    );
  }

  const db = await adminFirestore();
  if (!db) return NextResponse.json({ error: "Secure signup storage is unavailable" }, { status: 503 });
  const ref = db.collection("users").doc(actor.uid);
  try {
    if ((await ref.get()).exists) return NextResponse.json({ error: "A signup profile already exists for this account." }, { status: 409 });
  } catch (error) {
    console.error("[signup] existing-profile check failed", error);
    return NextResponse.json({ error: "Secure signup storage is unavailable" }, { status: 503 });
  }

  /*
   * The durable signup budget, and the single use of the CAPTCHA nonce. The
   * hourly counter, the daily upload cap and the per-hash locks were spent at
   * upload time; this reservation is the submit cap and the replay guard. It
   * also re-checks that intake is open and this account is not restricted.
   */
  try {
    await reserveAttempt(
      await intakeDb(),
      subjectFor(actor, request, (request.headers.get("x-rabis-device") || "").trim()),
      { type: "submits", nonce: captcha.ok ? captcha.nonce : "" }
    );
  } catch (error) {
    if (error instanceof RequestError) {
      return NextResponse.json(
        { error: error.message, code: error.code, retryable: error.status === 422 || error.status === 429 },
        { status: error.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    throw error;
  }

  let evidenceHashes: Record<string, string> = {};
  let screeningState: "screened_pass" | "manual_review_required" | "verification_unavailable" = "manual_review_required";
  let screeningReasons = ["human-review-required"];
  /**
   * Everything the screening recorded, keyed by check.
   *
   * Typed loosely for the Firestore record but the identity entry is held
   * separately as well, because the two things stored from it — the outcome and
   * the sentence Rabi reads — must be written even though the rest is opaque.
   */
  let screeningChecks: Record<string, unknown> = {};
  let identityRecord: { outcome: string; sentence: string } = { outcome: "not-checked", sentence: "" };
  /**
   * The 8-byte perceptual hashes of the three images, as hex.
   *
   * Kept beside `evidenceHashes` rather than inside it because they answer a
   * different question: SHA-256 identifies a file, dHash identifies a picture.
   * A stolen card re-encoded through WhatsApp changes the first and not the
   * second.
   */
  let perceptualHashes: Record<string, string> = {};
  /** The collision the duplicate check found, if any. */
  let duplicateOf: { hash: string; field: string } | null = null;
  /** The outcome of the two-signal rule, written to the record for Rabi. */
  let risk: CardRiskAssessment | null = null;
  /** The card lock this submission tried to claim. */
  let cardLockId: string | null = null;
  /** True when vision said the evidence came off a screen. */
  let screenPhoto = false;
  /**
   * The name comparison's verdict, lifted out of the block that computes it.
   *
   * `identity` is scoped to the gate that produced it, and the risk rule runs
   * later. Carrying the one field it needs is clearer than re-deriving it from
   * the outcome string, which conflates "name matched" with "dob matched".
   */
  let nameVerdict: "match" | "partial" | "mismatch" | "inconclusive" = "inconclusive";
  const digests: Record<string, EvidenceDigest> = {};
  /* The bytes behind the four uploads, keyed by slot. */
  let stages: EvidenceSlots;
  {
    /*
     * Claim-bound intake. Every file was staged by this applicant — or by the
     * capture device that is now creating the account — is single use, has not
     * expired, sits in the slot the form declares, and its live bytes must hash
     * to what the upload stored. No URL is ever trusted on its own, and a
     * reused, stale or swapped file cannot enter the application.
     */
    const stageDocs = await Promise.all(stagingRefs(db, body).map((stageRef) => stageRef.get()));
    const reads = stageDocs.map((doc) => doc.data() as StagedEvidence | undefined);
    const device = (request.headers.get("x-rabis-device") || "").trim().slice(0, 64);
    try {
      stages = validateSet(reads, actor.uid, body);
    } catch (firstError) {
      const deviceUid = subjectFor(null, request, device).uid;
      try {
        stages = validateSet(reads, deviceUid, body);
      } catch {
        if (firstError instanceof RequestError && firstError.code === "evidence-reused") {
          return NextResponse.json(
            {
              error: "That file has already been used. Please take new photos and record a new face check.",
              code: "evidence-reused",
              retryable: true,
            },
            { status: 422, headers: { "Cache-Control": "no-store" } }
          );
        }
        return NextResponse.json(
          {
            error: "Your uploads have expired or do not match this application. Please take fresh photos and a new recording.",
            code: "evidence-expired",
            retryable: true,
          },
          { status: 422, headers: { "Cache-Control": "no-store" } }
        );
      }
    }
  }

  try {
    for (const slot of SLOTS) {
      const stage = stages[slot];
      const bytes = await fetchEvidence(stage.url, kindOf(slot), stage.sha256);
      digests[slot] = {
        sha256: stage.sha256,
        mime: kindOf(slot) === "video" ? "video/webm" : "image/jpeg",
        bytes: bytes.byteLength,
        base64: Buffer.from(bytes).toString("base64"),
      };
    }
    evidenceHashes = Object.fromEntries(SLOTS.map((slot) => [slot, stages[slot].sha256]));

    /*
     * The identity clip is examined again here, on the exact bytes being
     * submitted. The upload route already decoded frames and refused stills,
     * replays and non-person subjects; this re-check confirms the recording
     * still carries that analysis and is chained to the selfie in THIS
     * application. What the machine saw travels to Rabi as a sentence.
     */
    if (video && digests.video) {
      const clipBytes = Buffer.from(digests.video.base64 ?? "", "base64");
      const probe = probeVideo(new Uint8Array(clipBytes));
      if (!probe || !probe.ok) {
        return NextResponse.json(
          {
            error: "That recording is not a video file we can read. Please record the short check again.",
            code: "video-unreadable",
            retryable: true,
          },
          { status: 422, headers: { "Cache-Control": "no-store" } }
        );
      }
      if (probe.durationMs !== null && probe.durationMs < 2500) {
        return NextResponse.json(
          { error: "That recording is too short to be the face check. Please record the full check again.", code: "video-too-short", retryable: true },
          { status: 422, headers: { "Cache-Control": "no-store" } }
        );
      }
      if (probe.durationMs !== null && probe.durationMs > 45_000) {
        return NextResponse.json(
          { error: "That recording is too long. Please record the short check again.", code: "video-too-long", retryable: true },
          { status: 422, headers: { "Cache-Control": "no-store" } }
        );
      }
      const check: RecordingCheck | undefined = stages.video.recording;
      if (
        !check ||
        check.clipHash !== stages.video.sha256 ||
        check.selfieHash !== stages.selfie.sha256 ||
        !check.motion ||
        check.faceFrames < 2 ||
        !check.prompt
      ) {
        console.warn("[signup] recording analysis missing or unchained", { uid: actor.uid });
        return NextResponse.json(
          {
            error: "We could not verify the face recording. Please record the face check again with the camera.",
            code: "video-unverified",
            retryable: true,
          },
          { status: 422, headers: { "Cache-Control": "no-store" } }
        );
      }
      // Recorded with the application so Rabi sees what the machine saw.
      screeningChecks.recording = { ...check, summary: summarizeRecording(check) };
    }

    /*
     * The perceptual hash, computed from the bytes already in memory.
     *
     * A failure here is not a failure of the application. `dHashFromGrid`
     * returns null for an image it cannot decode to a grid, and that is
     * recorded as "unknown" rather than "new" — the difference matters,
     * because "unknown" must never be counted as evidence that the image is
     * original.
     */
    for (const [field, digest] of Object.entries(digests)) {
      if (field === "video" || !digest.base64) continue;
      try {
        const grid = await decodeToGrid(Buffer.from(digest.base64, "base64"));
        const hash = dHashFromGrid(grid);
        if (hash) perceptualHashes[field] = hash;
      } catch {
        /* unreadable image: leave the field absent rather than guess */
      }
    }
  } catch {
    /*
     * The evidence could not be verified byte-for-byte. If we cannot see the
     * documents, we cannot accept a submission that claims to have them.
     */
    console.error("[signup] evidence could not be verified", { uid: actor.uid });
    return NextResponse.json(
      {
        error: "We could not read the photos you uploaded. Check your connection and submit again, or contact Rabi on WhatsApp.",
        code: "kyc-evidence-unavailable",
        retryable: true,
      },
      { status: 422, headers: { "Cache-Control": "no-store" } }
    );
  }

  /*
   * Gate 0.5: the deterministic verdict.
   *
   * Runs before any model is asked anything, on the files actually referenced by
   * this submission. It is the check that cannot be talked out of a decision: an
   * MRZ whose ICAO check digits do not compute, a card number that disagrees
   * with the one the applicant typed, or a selfie containing no skin are all
   * facts about the bytes, not opinions.
   *
   * Only a `rejected` verdict stops the submission here. Anything the checks
   * could not read falls through to the AI and then to Rabi, so a bad camera is
   * never treated as fraud.
   */
  if (!documentsDeferred && digests.front && digests.back && digests.selfie) {
    const deterministic = await screenDeterministically({
      front: { url: front as string, bytes: digests.front.base64 ? Buffer.from(digests.front.base64, "base64") : undefined },
      back: { url: back as string, bytes: digests.back.base64 ? Buffer.from(digests.back.base64, "base64") : undefined },
      selfie: {
        url: selfie as string,
        bytes: digests.selfie.base64 ? Buffer.from(digests.selfie.base64, "base64") : undefined,
      },
      // Empty on a fresh client; `matchTypedPin` reports "not possible" rather
      // than a failure when there is nothing to compare.
      typedPin: cardNumber || suppliedCardNumber,
    });

    screeningChecks = { ...screeningChecks, deterministic: deterministic.checks };

    if (deterministic.state === "rejected") {
      console.info("[signup] deterministic screening refused an application", {
        uid: actor.uid,
        reasons: deterministic.reasons,
      });
      return NextResponse.json(
        {
          error: deterministicRejectionMessage(deterministic.reasons),
          code: "kyc-screening-rejected",
          reasons: deterministic.reasons,
          retryable: true,
        },
        { status: 422, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (deterministic.state === "manual_review_required" || deterministic.state === "verification_unavailable") {
      screeningReasons = [...screeningReasons, ...deterministic.reasons].slice(0, 40);
    }

    /*
     * Does the card belong to the person who applied?
     *
     * The MRZ on the back is the only identity data a photographed Ghana Card
     * gives up reliably, and it carries the holder's name, date of birth and sex.
     * Those are compared with what the member typed on step one.
     *
     * A disagreement never blocks the application. It is recorded, it becomes a
     * sentence on Rabi's screen, and she decides — because the alternative is
     * refusing a citizen whose married name is on the card, and that has to be
     * the worse outcome.
     */
    const cardIdentity = await readCardIdentity(
      digests.back.base64 ? Buffer.from(digests.back.base64, "base64") : null
    );
    const identity = checkIdentityAgainstCard(typedIdentity, cardIdentity);
    screeningChecks = { ...screeningChecks, identity };
    identityRecord = { outcome: identity.outcome, sentence: identity.sentence };
    nameVerdict = identity.name.verdict;

    /*
     * Store the card's own number, not a typed one.
     *
     * The member no longer types it, so the only trustworthy source is the MRZ.
     * A number that was sent is kept only when the card confirmed it — otherwise
     * the application would record a number nobody verified. When the MRZ could
     * not be read the field stays empty and says so, which is honest, rather than
     * storing digits of unknown provenance in an identity record.
     */
    if (cardIdentity) {
      const mrzDigits = (cardIdentity.documentNumber ?? "").replace(/\D/g, "");
      /*
       * A card whose number cannot be read cannot be locked.
       *
       * That is deliberate: a lock keyed on a partial or misread number would
       * either collide with a different citizen's card or be trivially evaded by
       * scratching the back. The absence is recorded so Rabi knows this
       * application is not covered by the one-card-one-account rule, instead of
       * assuming that a missing lock means the check passed.
       */
      if (mrzDigits.length < 9) {
        screeningReasons = Array.from(
          new Set([...screeningReasons, "card-lock-not-possible-number-unreadable"])
        ).slice(0, 40);
      }
      if (mrzDigits.length >= 9) {
        const cardDigits = mrzDigits.slice(-9);
        mrzCardNumber = cardDigits;
        /*
         * Do NOT rebuild the printed PIN from the MRZ check digit.
         *
         * The obvious-looking `GHA-${cardDigits}-${mrzCheckDigit(cardDigits)}`
         * was tried and is wrong: for the genuine card in the test fixtures the
         * MRZ carries check digit 9 while the card is printed GHA-002089279-3.
         * Ghana's printed check digit is not the ICAO one, so computing it would
         * put a number in the identity record that no card in the country
         * carries — a fabricated identifier, worse than a missing one.
         *
         * So the printed number is kept only when a client sent one and its nine
         * digits agree with the card. Otherwise the field is left empty and the
         * MRZ digits are recorded separately, under a name that says what they are.
         */
        if (validateGhanaCardFormat(suppliedCardNumber) && digitsOf(suppliedCardNumber).includes(cardDigits)) {
          cardNumber = suppliedCardNumber.toUpperCase();
        }

        /*
         * The lock id, from the MRZ digits rather than the printed PIN.
         *
         * The check digit is deliberately excluded: it is a function of the
         * other digits, so including it adds nothing, and different readers
         * disagree about whether Ghana's printed check digit is the ICAO one
         * (it is not). Nine digits of payload are the stable part.
         */
        cardLockId = crypto.createHash("sha256").update(`gha-mrz:${cardDigits}`).digest("hex");
      }
    }

    if (identity.outcome === "inconsistent") {
      screeningReasons = [...screeningReasons, `identity-${identity.name.verdict}`, `identity-dob-${identity.dateOfBirth}`].slice(0, 40);
      console.info("[signup] typed name does not match the card", {
        uid: actor.uid,
        outcome: identity.outcome,
      });
    }
  }

  /*
   * Gate 0.5: gather the fraud evidence.
   *
   * This block collects facts; the verdict is taken later, after vision, and
   * written by `assessCardRisk`. Only one thing is decided here — whether this
   * picture has been used on another application — and even that is reported,
   * never acted on alone.
   */
  if (!documentsDeferred) {
    /*
     * Look for a reused picture among submissions already stored.
     *
     * Bounded to the last 30 days and 200 applications, which is a single
     * indexed query and runs once per signup. It is enough to catch a ring
     * working within a season; a fraudster who spreads reuse across months or
     * keeps under the cap defeats it. That limitation is real and is recorded
     * in docs/KYC-HARDENING-PLAN.md rather than left implicit here.
     *
     * A failure is not evidence of anything: the catch below records it and the
     * submission proceeds to Rabi exactly as it would have.
     */
    try {
      const recent = await db
        .collection("users")
        .where("kycSubmittedAt", ">=", new Date(Date.now() - 30 * 24 * 60 * 60 * 1000))
        .limit(200)
        .get();

      const known: { hash: string; field: string; uid: string }[] = [];
      recent.forEach((snapshot) => {
        if (snapshot.id === actor.uid) return;
        const stored = snapshot.get("kycPerceptualHashes") as Record<string, string> | undefined;
        if (!stored) return;
        for (const [field, hash] of Object.entries(stored)) {
          if (typeof hash === "string") known.push({ hash, field, uid: snapshot.id });
        }
      });

      for (const [field, hash] of Object.entries(perceptualHashes)) {
        const match = known.find((candidate) => {
          const distance = hashDistance(hash, candidate.hash);
          return distance !== null && distance <= SAME_IMAGE_DISTANCE;
        });
        if (match) {
          duplicateOf = { hash: match.hash, field };
          break;
        }
      }
    } catch (error) {
      /*
       * A failed lookup is not evidence of anything. It is recorded so the gap
       * is visible, and the submission proceeds to Rabi as it would have.
       */
      console.warn("[signup] duplicate-image check could not run", { uid: actor.uid, error: (error as Error).message });
    }

  }

  /*
   * Gate 1: the AI screening verdict.
   *
   * This is the authoritative check. The upload route already refused an
   * unusable selfie in real time, but that path can be skipped by a client that
   * talks to this endpoint directly, so the same question is asked again here
   * about the files that are actually referenced in the submission.
   *
   * Three outcomes, and they are not interchangeable:
   *
   *   rejected  -> the application is refused. No Firestore record: nothing for
   *                Rabi to review, nothing for the member to "wait out".
   *   pass      -> stored as screened_pass, still pending human approval.
   *   no answer -> stored as manual_review_required. An AI outage must never
   *                be the reason a real applicant is blocked, but it must also
   *                never be recorded as a pass.
   */
  /*
   * Manual-review pivot.
   *
   * Nothing here sends a Ghana Card, a selfie or a video to a third party any
   * more. Gemini and OpenRouter are gone; the only automated checks left run on
   * this server and are deterministic:
   *
   *   - the local face detector, which refuses frames with no person in them
   *   - card geometry and printed-content checks
   *   - MRZ and printed-number comparison
   *   - the perceptual hash for duplicate evidence
   *
   * Every application that survives those now goes to Rabi, by design rather
   * than as a fallback. That is the state that used to mean "the AI was
   * unavailable"; it is now the normal, intended path, so it is recorded with a
   * reason that says exactly that instead of implying the member is suspicious.
   *
   * `verification_unavailable` is deliberately NOT used here. It implied a
   * broken check and sent Rabi looking in the wrong place. Manual review is not
   * a degraded state.
   */
  if (!documentsDeferred) {
    screeningState = "manual_review_required";
    screeningReasons = ["human-review-required", "manual-review-pivot"];
  }

  /*
   * Gate 1.5: the two-signal decision, now that every input exists.
   *
   * The deterministic checks have all run by this point, so the template
   * finding, the MRZ result and the name comparison are known. This is the only
   * place a machine is allowed to refuse without asking Rabi, and it may do so
   * only when two independent signals agree.
   *
   * Since the manual-review pivot there is no vision verdict to contribute a
   * `screenPhoto` signal, so that input is always false here. The rule itself is
   * unchanged: it still needs two independent agreeing signals.
   */
  if (!documentsDeferred) {
    const deterministicChecks = screeningChecks.deterministic as
      | Record<string, { status?: string }>
      | undefined;

    risk = assessCardRisk({
      nameMatch: nameVerdict,
      templateDetected: deterministicChecks?.["card-template"]?.status === "fail",
      duplicateImage: duplicateOf !== null,
      liveCapture: body.selfieCaptureMode === "live-camera",
      screenPhoto,
      mrzInvalid: deterministicChecks?.["card-mrz"]?.status === "inconclusive",
    });

    screeningChecks = { ...screeningChecks, risk };

    if (risk.decision === "auto-refuse") {
      /*
       * Policy: a machine never turns an applicant away on its own. Two
       * agreeing signals become a loud flag at the top of Rabi's queue, not a
       * verdict — the signals share causes (a re-photographed card shows a
       * screen AND duplicates pixels), and wrongly refusing a real citizen is
       * the worse failure for a savings club. The decision and its signals are
       * stored on the application for her to weigh.
       */
      console.info("[signup] two independent risk signals flagged", { uid: actor.uid });
      screeningReasons = Array.from(
        new Set([...screeningReasons, ...risk.signals, "machine-refusal-overridden-human-review"])
      ).slice(0, 40);
    }

    if (risk.decision === "flag-for-review") {
      screeningReasons = Array.from(new Set([...screeningReasons, ...risk.signals])).slice(0, 40);
    }
  }

  try {
    /*
     * Annotated for the same reason as the decision route: the SDK's inferred
     * generic for this callback resolved to `any` on CI and failed
     * `noImplicitAny` there while passing locally. Naming the type removes the
     * dependency on inference entirely.
     */
    await db.runTransaction(async (transaction: Transaction) => {
      const existing = await transaction.get(ref);
      if (existing.exists) throw new Error("application-exists");

      /*
       * One Ghana Card, one account.
       *
       * The lock is keyed on a SHA-256 of the MRZ document number, never the
       * printed PIN. Two reasons: the MRZ number is what the ICAO checksums
       * already validated, so it is the trustworthy identifier; and hashing it
       * means neither the collection ids nor the rules ever carry a citizen's
       * real card number.
       *
       * It is read and written inside this transaction so two applications
       * racing on the same card cannot both win. A separate read-then-write
       * would leave exactly the window a fraud ring needs.
       *
       * The stored record keeps `{ uid, createdAt }` by the owner's explicit
       * decision, so Rabi can see *which* account holds the card and tell a
       * stolen identity from a spouse sharing one. It is server-written only;
       * the rules deny all client access.
       */
      if (cardLockId) {
        const lockRef = db.collection("cardLocks").doc(cardLockId);
        const lock = await transaction.get(lockRef);
        if (lock.exists) {
          const holder = lock.get("uid");
          if (holder && holder !== actor.uid) {
            throw new Error(`card-already-claimed:${holder}`);
          }
        } else {
          transaction.create(lockRef, {
            uid: actor.uid,
            createdAt: FieldValue.serverTimestamp(),
          });
        }
      }

      /*
       * Claim the staged evidence: single use, owner bound, and locked. The
       * rows were written by the upload route with the SHA-256 of the exact
       * bytes now in this application; if any of them has already been claimed,
       * expired, or is not this applicant's, the submission stops.
       */
      {
        const stageRefsNow = stagingRefs(db, body);
        const stageDocsNow = await transaction.getAll(...stageRefsNow);
        for (const [index, slot] of SLOTS.entries()) {
          const data = stageDocsNow[index].data() as StagedEvidence | undefined;
          const accepted = stages[slot];
          if (!data || data.uid !== accepted.uid || data.sha256 !== accepted.sha256) {
            throw new Error("evidence-reused");
          }
          const lockRef = db.collection("evidenceLocks").doc(data.sha256);
          const lock = await transaction.get(lockRef);
          if (!lock.exists || lock.get("claimed") === true) throw new Error("evidence-reused");
          transaction.update(lockRef, {
            claimed: true,
            claimedBy: actor.uid,
            claimedAt: FieldValue.serverTimestamp(),
          });
          transaction.delete(stageRefsNow[index]);
        }
      }

      /*
       * The alert row is part of the same transaction: no application can be
       * saved without its notification record, so Rabi's queue is never silent
       * even if every mail transport is down.
       */
      createAlertInTransaction(transaction, db, `submit-${actor.uid}`, {
        uid: actor.uid,
        name,
        phone,
        plan,
        submittedAtIso: new Date().toISOString(),
      });

      transaction.create(ref, {
        name,
        email,
        phone,
        location,
        plan,
        plans: [plan],
        /*
         * The legal identity, stored beside the card it was checked against, so
         * Rabi can put the two side by side without opening the images. The
         * outcome sentence is stored too: it is what she reads first.
         */
        firstName: typedIdentity.firstName,
        lastName: typedIdentity.lastName,
        otherNames: typedIdentity.otherNames,
        previousNames: typedIdentity.previousNames,
        dateOfBirth: typedIdentity.dateOfBirth,
        sex: typedIdentity.sex,
        nationality: typedIdentity.nationality,
        placeOfIssuance: typedIdentity.placeOfIssuance,
        kycIdentityOutcome: identityRecord.outcome,
        kycIdentitySentence: identityRecord.sentence,
        ghanaCardNumber: cardNumber,
        /*
         * The verified identifier. `ghanaCardNumber` above may be empty on a
         * fresh client, so screens that need "the card's number" read this.
         */
        ghanaCardMrzNumber: mrzCardNumber,
        ghanaCardFront: front,
        ghanaCardBack: back,
        passportPhoto: selfie,
        faceScanVideo: video,
        documentsDeferred: false,
        gpsLat: typeof body.gpsLat === "number" && Number.isFinite(body.gpsLat) ? body.gpsLat : 0,
        gpsLng: typeof body.gpsLng === "number" && Number.isFinite(body.gpsLng) ? body.gpsLng : 0,
        gpsAddress: boundedText(body.gpsAddress, 300) ?? "Unknown, pending",
        locationSource,
        locationAccuracy: typeof body.locationAccuracy === "number" && Number.isFinite(body.locationAccuracy)
          ? body.locationAccuracy
          : null,
        locationReview: body.locationReview !== false || typedLocation,
        locationAttempts,
        status: "pending",
        kycReviewStatus: "manual_review_required",
        kycScreeningState: screeningState,
        kycScreeningReasons: screeningReasons,
        kycScreeningChecks: screeningChecks,
        kycScreeningModelVersion: "advisory-screening-v2",
        kycReviewReason: String(screeningState) === "screened_pass"
            ? "Automated screening signals recorded; explicit human review still required"
            : screeningReasons.join(", "),
        kycSubmittedAt: FieldValue.serverTimestamp(),
        kycPolicyVersion: POLICY_VERSION,
        kycSubmissionVersion: crypto.randomUUID(),
        evidenceHashes,
        /*
         * The perceptual hashes, so a future application can be compared with
         * this one. Stored beside the SHA-256 rather than instead of it: the
         * first answers "same file", the second answers "same picture".
         */
        kycPerceptualHashes: perceptualHashes,
        /** How the selfie was obtained: live camera, or the no-camera fallback. */
        kycSelfieCaptureMode:
          typeof body.selfieCaptureMode === "string" ? body.selfieCaptureMode.slice(0, 40) : "",
        /** The two-signal rule's verdict, with the reasons Rabi reads. */
        kycRiskDecision: risk?.decision ?? "accept-for-review",
        kycRiskSignals: risk?.signals ?? [],
        kycRiskSentence: risk?.sentence ?? "",
        /** The card lock this application holds, if the MRZ could be read. */
        kycCardLock: cardLockId ?? "",
        /** The loud flag for a photographed screen, kept separate so it sorts. */
        kycScreenPhoto: screenPhoto,
        kycDuplicateOf: duplicateOf ?? null,
        termsAccepted: true,
        termsAcceptedAt: FieldValue.serverTimestamp(),
        createdAt: FieldValue.serverTimestamp(),
        whatsappLink: "",
      });
    });
    // Deliver the alert now; whatever happens, the alert row already exists
    // and the admin's missed-alert sweep can retry anything unsent.
    void deliverAlert(db, `submit-${actor.uid}`, {
      uid: actor.uid,
      name,
      phone,
      plan,
      submittedAtIso: new Date().toISOString(),
    });

    return NextResponse.json({ ok: true, status: "pending", kycReviewStatus: "manual_review_required", screeningState }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "evidence-reused") {
      return NextResponse.json(
        {
          error: "That file has already been used. Please take new photos and record a new face check.",
          code: "evidence-reused",
          retryable: true,
        },
        { status: 422, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (error instanceof Error && error.message === "application-exists") {
      return NextResponse.json({ error: "An application already exists for this account" }, { status: 409 });
    }
    /*
     * The card is already claimed by a different account.
     *
     * Deliberately a 409 with a plain sentence and no mention of *who* holds it.
     * The owner needs to see the link (the lock document carries `uid`), but the
     * applicant must not be told another person's account id, and a fraudster
     * must not learn from the response whether the card is real and simply
     * already used. `kycCardLockConflicts` records the attempt for her.
     */
    if (error instanceof Error && error.message.startsWith("card-already-claimed:")) {
      const holder = error.message.slice("card-already-claimed:".length);
      // No card number, no holder id: logs never carry identity data.
      console.info("[signup] card already claimed by another account", { uid: actor.uid });
      try {
        await db.collection("cardLockAttempts").add({
          uid: actor.uid,
          holder,
          cardLock: cardLockId,
          at: FieldValue.serverTimestamp(),
        });
      } catch {
        /* the refusal stands even if the audit write fails */
      }
      return NextResponse.json(
        {
          error:
            "This Ghana Card is already linked to another account. If this card is yours, message Rabi on WhatsApp and she will sort it out.",
          code: "card-already-claimed",
        },
        { status: 409, headers: { "Cache-Control": "no-store" } }
      );
    }
    console.error("[signup] secure application write failed:", (error as Error).message);
    return NextResponse.json({ error: "Could not securely save the application" }, { status: 503 });
  }
}
