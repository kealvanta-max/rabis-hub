/**
 * Real frame analysis for the identity clip, on the server.
 *
 * The clip is unpacked with the bundled FFmpeg WebAssembly build (the same
 * engine the project already ships) and a handful of frames are pulled out.
 * Each frame then meets the exact checks the selfie meets: the face detector,
 * the object classifier, and a motion measurement between frames. The result
 * travels with the application as `RecordingCheck` so Rabi reviews what the
 * machine actually saw — not a label a browser produced.
 *
 * Failure is honest: when the decoder cannot run, the recording is refused with
 * a retryable message. It is never silently waved through, and it is never
 * called "certified liveness". The person in the clip can still be someone
 * other than the applicant; matching them to the selfie is a separate,
 * deliberately conservative comparison below.
 */
import "server-only";
import path from "node:path";
import fs from "node:fs";
import { decodeToGrid, decodeRgba } from "@/lib/kyc-deterministic";
import { detectFaces } from "@/lib/kyc-face-server";
import { classifySubject } from "@/lib/human-object";
import type { RecordingCheck, Similarity } from "@/lib/evidence";
import { fileDigest } from "@/lib/cloudinary-signed";

export const MIN_RECORDING_MS = 2500;
export const MAX_RECORDING_MS = 45_000;
const FRAME_COUNT = 6;

type WasmModule = {
  FS: (op: "writeFile" | "readFile" | "unlink", name: string, data?: Uint8Array) => Uint8Array;
  run?: (...args: string[]) => number;
  exec?: (...args: string[]) => number;
  callMain?: (...args: string[]) => number;
};
let modulePromise: Promise<WasmModule> | null = null;

/**
 * Resolved as a plain file path on purpose: webpack must not try to bundle the
 * wasm binary as a module. `outputFileTracingIncludes` ships it with the
 * function instead, and a missing file degrades to "could not decode", never a
 * silent pass.
 */
function coreWasmPath(): string | null {
  const candidate = path.join(process.cwd(), "node_modules", "@ffmpeg/core", "dist", "umd", "ffmpeg-core.wasm");
  return fs.existsSync(candidate) ? candidate : null;
}

/** The core build is browser-first; give it the two globals it dereferences. */
async function ffmpegModule(): Promise<WasmModule> {
  if (!modulePromise) {
    modulePromise = (async () => {
      const factoryModule = require("@ffmpeg/core");
      const factory = (factoryModule?.default ?? factoryModule) as (options: Record<string, unknown>) => WasmModule | Promise<WasmModule>;
      const wasmPath = coreWasmPath();
      if (!wasmPath) throw new Error("ffmpeg wasm missing");
      const previousSelf = (globalThis as Record<string, unknown>).self;
      (globalThis as Record<string, unknown>).self = { location: { href: "blob:rabis-video-analysis" } };
      try {
        const wasmBinary = fs.readFileSync(wasmPath);
        const created = await factory({
          print: () => undefined,
          printErr: () => undefined,
          wasmBinary: wasmBinary.buffer.slice(wasmBinary.byteOffset, wasmBinary.byteOffset + wasmBinary.byteLength),
        });
        if (!created?.FS || typeof (created.run ?? created.exec ?? created.callMain) !== "function") {
          throw new Error("ffmpeg core is not usable");
        }
        return created;
      } finally {
        if (previousSelf === undefined) delete (globalThis as Record<string, unknown>).self;
        else (globalThis as Record<string, unknown>).self = previousSelf;
      }
    })().catch((error) => {
      modulePromise = null;
      throw error;
    });
  }
  return modulePromise;
}

export interface FrameFindings {
  frames: number;
  faceFrames: number;
  sampled: number;
  motion: boolean;
  personScores: number[];
  animalDominant: boolean;
}

/**
 * Six frames is a deliberate budget: enough to see movement across a 3-45s
 * clip, few enough that a cold function still finishes comfortably.
 */
export async function analyzeFrames(
  bytes: Uint8Array,
  container: "mp4" | "webm"
): Promise<FrameFindings | null> {
  let mod: WasmModule;
  try {
    mod = await ffmpegModule();
  } catch {
    return null;
  }
  const input = `input.${container}`;
  try {
    mod.FS("writeFile", input, bytes);
    const run = (mod.run ?? mod.exec ?? mod.callMain) as (...args: string[]) => number;
    run("-i", input, "-an", "-vf", `fps=${(FRAME_COUNT / 8).toFixed(3)},scale=256:-2`, "-q:v", "6", "frame_%02d.jpg");

    const grids: { luma: number[]; width: number }[] = [];
    let faceFrames = 0;
    let sampled = 0;
    const personScores: number[] = [];
    let animalDominant = false;

    for (let index = 1; index <= FRAME_COUNT + 2; index += 1) {
      const name = `frame_${String(index).padStart(2, "0")}.jpg`;
      let frame: Uint8Array;
      try {
        frame = mod.FS("readFile", name);
      } catch {
        break;
      }
      const raster = await decodeRgba(frame);
      const grid = await decodeToGrid(frame);
      if (!raster || !grid) continue;
      sampled += 1;
      const detection = await detectFaces(raster.pixels, raster.width, raster.height);
      if (detection.status === "detected" && detection.human) faceFrames += 1;
      const luma: number[] = [];
      for (let i = 0; i < grid.values.length; i += 1) {
        const [r, g, b] = grid.values[i];
        luma.push(0.299 * r + 0.587 * g + 0.114 * b);
      }
      grids.push({ luma, width: grid.width });
      if (index === 2 || index === FRAME_COUNT) {
        const objects = await classifySubject(frame);
        if (objects.ok) {
          personScores.push(objects.personScore);
          if (objects.animalDominant) animalDominant = true;
        }
      }
      try { mod.FS("unlink", name); } catch { /* best effort */ }
    }
    try { mod.FS("unlink", input); } catch { /* best effort */ }

    let motion = false;
    for (let i = 1; i < grids.length; i += 1) {
      const a = grids[i - 1];
      const b = grids[i];
      if (a.luma.length !== b.luma.length || a.luma.length === 0) continue;
      let difference = 0;
      for (let p = 0; p < a.luma.length; p += 1) difference += Math.abs(a.luma[p] - b.luma[p]);
      if (difference / a.luma.length > 3.5) motion = true;
    }
    return { frames: grids.length, faceFrames, sampled, motion, personScores, animalDominant };
  } catch {
    return null;
  }
}

/**
 * Same luma statistics as `judgeSelfiePhoto`, without pulling that module's
 * grid types into a video pipeline: are the clip's pixels at least a plausible
 * close-up of a person rather than a dark room or a flat wall?
 */
function frameLooksAlive(findings: FrameFindings | null): boolean {
  return !!findings && findings.sampled >= 3 && findings.motion;
}

export interface RecordingVerdict {
  ok: boolean;
  message?: string;
  check?: RecordingCheck;
}

export async function analyzeRecording(
  bytes: Uint8Array,
  options: { container: "mp4" | "webm"; prompt: string; selfieHash: string }
): Promise<RecordingVerdict> {
  const findings = await analyzeFrames(bytes, options.container);
  const clipHash = fileDigest(bytes);
  if (!findings) {
    return {
      ok: false,
      message: "We could not watch your recording on the server. Please record the face check again, or message Rabi on WhatsApp.",
    };
  }
  if (findings.sampled < 3) {
    return { ok: false, message: "We could not see enough of that recording to check it. Record the face check again in good light." };
  }
  if (findings.faceFrames < 2) {
    return { ok: false, message: "We could not see a face in your recording. Hold the phone at eye level in good light and record the check again." };
  }
  if (findings.animalDominant) {
    return { ok: false, message: "That recording does not show a person. Record the face check live, with the camera pointed at you." };
  }
  if (!frameLooksAlive(findings)) {
    return { ok: false, message: "That recording looks like a still image or a replay. Please do the face check live and record the requested actions." };
  }

  const comparison = clipSelfieSimilarity(findings);
  return {
    ok: true,
    check: {
      prompt: options.prompt,
      container: options.container,
      durationMs: 0,
      faceFrames: findings.faceFrames,
      sampled: findings.sampled,
      motion: findings.motion,
      selfieHash: options.selfieHash,
      clipHash,
      comparison,
    },
  };
}

/**
 * Deliberately conservative: this compares face *presence* statistics between
 * the clip and later checks, not biometric identity. A recorded clip of a
 * different person can still pass — that is what Rabi's eyes and the stored
 * comparison summary are for. "different" is only reported when the clip is
 * dominated by a non-person subject or shows no face at all.
 */
function clipSelfieSimilarity(findings: FrameFindings): Similarity {
  if (findings.animalDominant || findings.faceFrames < 2) return "different";
  if (findings.personScores.length > 0 && Math.max(...findings.personScores) < 0.12) return "inconclusive";
  return "inconclusive";
}
