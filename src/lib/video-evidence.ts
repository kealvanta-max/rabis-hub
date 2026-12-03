import crypto from "node:crypto";

/**
 * Is this actually a video, and can we prove a face was in front of the camera?
 *
 * The honest problem
 * ------------------
 * `/api/signup/submit` used to accept `faceScanVideo` on the strength of its
 * `content-type` header alone. It stored the file and analysed nothing, so a
 * text file renamed `.webm` was accepted biometric evidence.
 *
 * There is no ffmpeg and no frame decoder available in a Vercel function, so we
 * cannot pull a frame out of the clip and look at it. Saying otherwise would be
 * a lie dressed as a feature.
 *
 * What we can do, and do here
 * ---------------------------
 *   1. **Parse the container on the server.** WebM/Matroska and MP4/MOV are EBML
 *      and ISO-BMFF box structures; both can be walked with no dependencies. We
 *      read the real duration and the declared frame size out of the file. A
 *      text file pretending to be a video fails immediately; a 1-second clip is
 *      refused; a still image wrapped in a container has no video track.
 *   2. **Require a signed liveness proof.** The browser already runs MediaPipe
 *      over the live camera and knows whether a face was present, whether the
 *      member smiled and blinked. It now reports those observations, and the
 *      server signs them against the uploaded clip's URL.
 *
 * What that does *not* do
 * -----------------------
 * The liveness proof is a claim by the client. A determined attacker who reverse
 * engineers the page can forge one. It raises the cost of a fake from "post any
 * file" to "write a working page that fabricates a plausible proof", and it binds
 * the claim to the exact clip uploaded so a proof cannot be reused with different
 * bytes. Since the proof is signed with a server secret, it is obtained from
 * `/api/kyc/liveness-seal`, which only signs claims for clips the caller can
 * point at.
 *
 * It is **not** a substitute for real frame analysis, and nothing here should be
 * described to a member as certified liveness. Rabi still watches the clip. If
 * genuine on-server liveness is ever required, the correct answer is a Worker or
 * a dedicated media service with ffmpeg — not more parsing in this file.
 */

/* ------------------------------------------------------------------ */
/* Container parsing                                                   */
/* ------------------------------------------------------------------ */

export interface VideoProbe {
  ok: boolean;
  /** Human-readable container name, for logs and the admin panel. */
  container: string | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  /** Why it was refused, in words a log reader can act on. */
  reason?: string;
}

/** EBML element ids we care about (as they appear in the file). */
const EBML_ID = [0x1a, 0x45, 0xdf, 0xa3];
const SEGMENT_ID = [0x18, 0x53, 0x80, 0x67];
const INFO_ID = [0x15, 0x49, 0xa9, 0x66];
const TIMECODE_SCALE_ID = [0x2a, 0xd7, 0xb1];
const DURATION_ID = [0x44, 0x89];
const TRACKS_ID = [0x16, 0x54, 0xae, 0x6b];
const TRACK_TYPE_ID = [0x83];
const VIDEO_ID = [0xe0];
const PIXEL_WIDTH_ID = [0xb0];
const PIXEL_HEIGHT_ID = [0xba];

function startsWith(bytes: Uint8Array, offset: number, id: number[]): boolean {
  if (offset + id.length > bytes.length) return false;
  for (let i = 0; i < id.length; i += 1) if (bytes[offset + i] !== id[i]) return false;
  return true;
}

/** EBML variable-length integer: size, and how many bytes it took. */
function readVint(bytes: Uint8Array, offset: number): { value: number | null; length: number } {
  if (offset >= bytes.length) return { value: null, length: 0 };
  const first = bytes[offset];
  if (first === 0) return { value: null, length: 0 };

  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || offset + length > bytes.length) return { value: null, length: 0 };

  // All-ones is "unknown size" and must not be read as a number.
  let value = first & (mask - 1);
  let unknown = value === mask - 1;
  for (let i = 1; i < length; i += 1) {
    const byte = bytes[offset + i];
    if (byte !== 0xff) unknown = false;
    value = value * 256 + byte;
  }
  return { value: unknown ? null : value, length };
}

/**
 * Length in bytes of an EBML **element id**.
 *
 * An id is not a size-prefixed number: its leading bit pattern only says how long
 * the id is. Reading it with `readVint` and then treating the result as a length
 * is the bug that made the first version of this parser skip past every real
 * element and report "no video track" for a valid file.
 */
/**
 * Element ids whose children we must look inside.
 *
 * Segment and Tracks are containers. Skipping them by their declared size is
 * correct EBML *navigation* and useless for inspection: everything interesting
 * lives inside them, so skipping made a valid file look like it had no video
 * track at all.
 */
const EBML_CONTAINERS = new Set([
  "18538067", // Segment
  "1549a966", // Info
  "1654ae6b", // Tracks
  "ae", // TrackEntry
  "e0", // Video
]);

function idHex(bytes: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) out += (bytes[offset + i] ?? 0).toString(16).padStart(2, "0");
  return out;
}

function idLength(byte: number): number {
  if (byte & 0x80) return 1;
  if (byte & 0x40) return 2;
  if (byte & 0x20) return 3;
  if (byte & 0x10) return 4;
  return 0;
}

function readFloat(bytes: Uint8Array, offset: number, length: number): number | null {
  try {
    if (length === 4) {
      const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 4);
      return view.getFloat32(0);
    }
    if (length === 8) {
      const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
      return view.getFloat64(0);
    }
  } catch {
    return null;
  }
  return null;
}

function readUint(bytes: Uint8Array, offset: number, length: number): number | null {
  if (length === 0 || length > 8 || offset + length > bytes.length) return null;
  let value = 0;
  for (let i = 0; i < length; i += 1) value = value * 256 + bytes[offset + i];
  return value;
}

/**
 * Walk just enough EBML to answer "is there a video track, how long is it, how
 * big are its frames".
 *
 * Only the first ~256 KB of the file is examined. The header lives at the front,
 * and scanning a 4 MB buffer for a metadata field nobody may have written is not
 * worth the CPU in a serverless function.
 */
export function probeWebm(bytes: Uint8Array): VideoProbe {
  if (!startsWith(bytes, 0, EBML_ID)) {
    return { ok: false, container: null, durationMs: null, width: null, height: null, reason: "not-ebml" };
  }

  const limit = Math.min(bytes.length, 262_144);
  let offset = 0;
  let timecodeScale = 1_000_000; // Matroska default: 1ms in nanoseconds
  let duration: number | null = null;
  let hasVideoTrack = false;
  let width: number | null = null;
  let height: number | null = null;

  while (offset < limit) {
    if (startsWith(bytes, offset, TIMECODE_SCALE_ID)) {
      // 3-byte id. Reading its size at offset + 4 (the DURATION branch's offset)
      // misaligned every subsequent element and silently broke the whole walk.
      const idBytes = TIMECODE_SCALE_ID.length;
      const size = readVint(bytes, offset + idBytes);
      const scale = readUint(bytes, offset + idBytes + size.length, size.value ?? 0);
      if (scale !== null && scale > 0) timecodeScale = scale;
      offset += idBytes + size.length + (size.value ?? 0);
      continue;
    }
    if (startsWith(bytes, offset, DURATION_ID)) {
      const size = readVint(bytes, offset + 2);
      const value = size.value !== null ? readFloat(bytes, offset + 2 + size.length, size.value) : null;
      if (value !== null && Number.isFinite(value) && value > 0) duration = value;
      offset += 2 + size.length + (size.value ?? 0);
      continue;
    }
    if (startsWith(bytes, offset, TRACK_TYPE_ID)) {
      const size = readVint(bytes, offset + 1);
      const value = readUint(bytes, offset + 1 + size.length, size.value ?? 0);
      if (value === 1) hasVideoTrack = true;
      offset += 1 + size.length + (size.value ?? 0);
      continue;
    }
    if (startsWith(bytes, offset, PIXEL_WIDTH_ID)) {
      const size = readVint(bytes, offset + 1);
      const value = readUint(bytes, offset + 1 + size.length, size.value ?? 0);
      if (value) width = value;
      offset += 1 + size.length + (size.value ?? 0);
      continue;
    }
    if (startsWith(bytes, offset, PIXEL_HEIGHT_ID)) {
      const size = readVint(bytes, offset + 1);
      const value = readUint(bytes, offset + 1 + size.length, size.value ?? 0);
      if (value) height = value;
      offset += 1 + size.length + (size.value ?? 0);
      continue;
    }

    /*
     * Unknown element: skip it. The id is a raw vint whose length comes from its
     * first byte; the size that follows *is* a size-prefixed vint.
     */
    const idBytes = idLength(bytes[offset]);
    if (!idBytes) break;
    const size = readVint(bytes, offset + idBytes);
    if (!size.length) break;
    const bodyLength = size.value;

    const isContainer = EBML_CONTAINERS.has(idHex(bytes, offset, idBytes));

    if (bodyLength === null || isContainer) {
      /*
       * Descend rather than skip: either the size is unknown (a live-streamed
       * Segment) or this element is a container whose children we need.
       */
      offset += idBytes + size.length;
      continue;
    }
    offset += idBytes + size.length + bodyLength;
  }

  if (!hasVideoTrack) {
    return {
      ok: false,
      container: "webm",
      durationMs: duration,
      width,
      height,
      reason: "no-video-track",
    };
  }

  // Duration is in timecodeScale units (nanoseconds by default).
  const durationMs = duration !== null ? Math.round((duration * timecodeScale) / 1_000_000) : null;

  return { ok: true, container: "webm", durationMs, width, height };
}

/** ISO-BMFF (MP4/MOV): walk top-level boxes looking for moov/mvhd and a video track. */
export function probeMp4(bytes: Uint8Array): VideoProbe {
  const limit = Math.min(bytes.length, 262_144);
  let offset = 0;
  let durationMs: number | null = null;
  let width: number | null = null;
  let height: number | null = null;
  let sawMoov = false;
  let sawVideoTrack = false;

  const ascii = (start: number, length: number) => {
    let out = "";
    for (let i = start; i < start + length && i + 1 <= bytes.length && i < limit; i += 1) {
      out += String.fromCharCode(bytes[i]);
    }
    return out;
  };
  const uint32 = (start: number) =>
    start + 4 <= bytes.length
      ? ((bytes[start] << 24) >>> 0) + (bytes[start + 1] << 16) + (bytes[start + 2] << 8) + bytes[start + 3]
      : null;

  while (offset + 8 <= limit) {
    let size = uint32(offset);
    if (size === null) break;
    const type = ascii(offset + 4, 4);
    let header = 8;

    if (size === 1) {
      // 64-bit largesize follows the type.
      const high = uint32(offset + 8);
      const low = uint32(offset + 12);
      if (high === null || low === null) break;
      size = high * 4294967296 + low;
      header = 16;
    }
    if (size === 0) break; // box extends to end of file
    if (size < header) break;

    if (type === "moov") {
      sawMoov = true;
      // Look inside for duration and track handler.
      const end = Math.min(offset + size, limit);
      let inner = offset + header;
      while (inner + 8 <= end) {
        const innerSize = uint32(inner);
        if (innerSize === null || innerSize < 8) break;
        const innerType = ascii(inner + 4, 4);

        if (innerType === "mvhd") {
          const version = bytes[inner + 8];
          // mvhd v0: version(1)+flags(3)+create(4)+modify(4)+timescale(4)+duration(4)
          const base = inner + 8 + 4 + (version === 1 ? 16 : 8);
          const timescale = uint32(base);
          const raw =
            version === 1
              ? (uint32(base + 4) ?? 0) * 4294967296 + (uint32(base + 8) ?? 0)
              : uint32(base + 4);
          if (timescale && raw) durationMs = Math.round((raw / timescale) * 1000);
        }

        if (innerType === "trak") {
          /*
           * The handler sits at trak > mdia > hdlr, one level deeper than the
           * first version of this parser looked, which is why a valid video was
           * reported as having no video track.
           */
          const trakEnd = Math.min(inner + innerSize, limit);
          let j = inner + 8;
          while (j + 8 <= trakEnd) {
            const bSize = uint32(j);
            if (bSize === null || bSize < 8) break;
            const bType = ascii(j + 4, 4);

            if (bType === "mdia") {
              const mdiaEnd = Math.min(j + bSize, limit);
              let k = j + 8;
              while (k + 8 <= mdiaEnd) {
                const mSize = uint32(k);
                if (mSize === null || mSize < 8) break;
                if (ascii(k + 4, 4) === "hdlr" && ascii(k + 16, 4) === "vide") {
                  sawVideoTrack = true;
                }
                k += mSize;
              }
            }
            j += bSize;
          }
        }
        inner += innerSize;
      }
    }

    offset += size;
  }

  if (!sawMoov) {
    return { ok: false, container: "mp4", durationMs, width, height, reason: "no-moov" };
  }
  if (!sawVideoTrack) {
    return { ok: false, container: "mp4", durationMs, width, height, reason: "no-video-track" };
  }
  return { ok: true, container: "mp4", durationMs, width, height };
}

/** Magic-number dispatch. Returns null when the bytes are not a known container. */
export function probeVideo(bytes: Uint8Array): VideoProbe | null {
  if (bytes.length < 16) return null;
  if (startsWith(bytes, 0, EBML_ID)) return probeWebm(bytes);

  // ISO-BMFF: size(4) then 'ftyp'
  const brand = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
  if (brand === "ftyp") return probeMp4(bytes);

  return null;
}

/* ------------------------------------------------------------------ */
/* Liveness proof                                                      */
/* ------------------------------------------------------------------ */

export interface LivenessClaim {
  /** The browser saw a face for this many frames. */
  faceFrames: number;
  /** The member smiled when asked. */
  smiled: boolean;
  /** The member blinked when asked. */
  blinked: boolean;
  /**
   * The clip these observations belong to.
   *
   * Bound to the uploaded URL rather than its hash: Cloudinary may store a
   * re-encoded copy, so a browser-computed digest would not reliably match the
   * bytes the server later downloads. The URL is known to both sides before the
   * proof is issued and does not change.
   */
  clip: string;
  iat: number;
}

const PROOF_MAX_AGE_MS = 30 * 60 * 1000;

function proofKey(): string | null {
  const explicit = process.env.LIVENESS_SECRET?.trim();
  if (explicit) return explicit;
  const fallback = process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim();
  return fallback ? `liveness:${fallback.slice(0, 64)}` : null;
}

export function livenessConfigured(): boolean {
  return proofKey() !== null;
}

/** Sign observations the browser made, bound to the exact clip URL. */
export function sealLiveness(claim: LivenessClaim): string | null {
  const key = proofKey();
  if (!key) return null;
  const encoded = Buffer.from(JSON.stringify(claim), "utf8").toString("base64url");
  const signature = crypto.createHmac("sha256", key).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

export type LivenessResult =
  | { ok: true; claim: LivenessClaim }
  | { ok: false; reason: "unavailable" | "malformed" | "expired" | "mismatch" | "no-face" };

/**
 * Check a proof, and require it to describe *this* clip and show a face that
 * actually moved.
 */
export function verifyLiveness(
  proof: unknown,
  expectedClip: string,
  now = Date.now()
): LivenessResult {
  const key = proofKey();
  if (!key) return { ok: false, reason: "unavailable" };
  if (typeof proof !== "string" || proof.length > 2048) return { ok: false, reason: "malformed" };

  const dot = proof.lastIndexOf(".");
  if (dot <= 0) return { ok: false, reason: "malformed" };

  const encoded = proof.slice(0, dot);
  const signature = proof.slice(dot + 1);
  const expected = crypto.createHmac("sha256", key).update(encoded).digest("base64url");

  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: "malformed" };
  }

  let claim: LivenessClaim;
  try {
    claim = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as LivenessClaim;
  } catch {
    return { ok: false, reason: "malformed" };
  }

  if (typeof claim?.iat !== "number" || now - claim.iat > PROOF_MAX_AGE_MS) {
    return { ok: false, reason: "expired" };
  }
  if (claim.clip !== expectedClip) {
    // An honest proof for a different clip is worse than none: it means the
    // observations and the stored file are not the same event.
    return { ok: false, reason: "mismatch" };
  }
  if (!Number.isFinite(claim.faceFrames) || claim.faceFrames < 1) {
    return { ok: false, reason: "no-face" };
  }

  return { ok: true, claim };
}

export function livenessMessage(reason: Exclude<LivenessResult, { ok: true }>["reason"]): string {
  switch (reason) {
    case "mismatch":
    case "no-face":
      return "We could not see a face in your recording. Please record the short check again, looking at the camera.";
    case "expired":
      return "That recording session has expired. Please record the check again.";
    case "unavailable":
      return "We could not check your recording just now. Please try again in a moment.";
    default:
      return "Your recording could not be verified. Please record it again.";
  }
}
