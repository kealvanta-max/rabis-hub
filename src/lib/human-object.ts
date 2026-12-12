/**
 * Independent "is this subject even a person?" evidence using the MIT-licensed
 * CenterNet object model (no face or identity data involved).
 *
 * Why this exists: the face detector confidently draws eyes on a dog photo.
 * A separate image classifier whose top classes include "dog"/"cat"/"bear"
 * gives Rabi one more honest signal. Its limits are stated in words everywhere
 * it is shown:
 *   - a *low* person score proves nothing (a tiny or dim photo of a real
 *     person can score low), so it can never reject on its own;
 *   - a high dog/cat score is meaningful only together with Rabi's own eyes.
 * The centre crop matters: a card photo showing a small portrait of a person
 * is not evidence that the person is applying, so we classify the subject in
 * the middle of the frame, where a selfie's face is.
 */
import * as tf from "@tensorflow/tfjs";
import "@tensorflow/tfjs-backend-wasm";
import { setWasmPaths } from "@tensorflow/tfjs-backend-wasm";
import path from "node:path";
import fs from "node:fs";
import { decodeRgba } from "@/lib/kyc-deterministic";
import { COCO_LABELS } from "@/lib/coco-labels";

export interface ObjectEvidence {
  ok: boolean;
  topClass: string | null;
  topScore: number;
  personScore: number;
  animalScore: number;
  animalClass: string | null;
  /** True when some animal class is the strongest thing in the picture. */
  animalDominant: boolean;
  reason?: string;
}

const ANIMALS = new Set(["bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra", "giraffe"]);
const LATENCY_CAP = 2500;
let cached: { model: tf.GraphModel } | null = null;
let warming: Promise<{ model: tf.GraphModel }> | null = null;

function modelDir() {
  const base = path.join(process.cwd(), "node_modules", "@vladmandic", "human", "models");
  return fs.existsSync(path.join(base, "centernet.json")) ? base : path.join(process.cwd(), "public", "kyc", "models");
}

async function load() {
  if (cached) return cached;
  if (!warming) {
    warming = (async () => {
      await tf.setBackend("wasm");
      /*
       * Kernels load from disk in Node. A URL prefix would make the server
       * fetch a relative path, which Node's fetch cannot do. The vendored
       * kernels live in public/kyc/tfjs and are traced into the function.
       */
      const kernelDir = path.join(process.cwd(), "public", "kyc", "tfjs");
      setWasmPaths(fs.existsSync(kernelDir) ? `${kernelDir}${path.sep}` : "/kyc/tfjs/");
      const dir = modelDir();
      const topology = JSON.parse(fs.readFileSync(path.join(dir, "centernet.json"), "utf8"));
      const binary = fs.readFileSync(path.join(dir, "centernet.bin"));
      const model = await tf.loadGraphModel(tf.io.fromMemory({
        modelTopology: topology.modelTopology ?? topology,
        weightSpecs: topology.weightsManifest?.[0]?.weights ?? [],
        weightData: binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength) as ArrayBuffer,
      }));
      cached = { model };
      return cached;
    })().catch((error) => { warming = null; throw error; });
  }
  return warming;
}

/** Best effort: when the model or labels are missing, say so instead of guessing. */
export async function classifySubject(bytes: Uint8Array): Promise<ObjectEvidence> {
  const empty: ObjectEvidence = { ok: false, topClass: null, topScore: 0, personScore: 0, animalScore: 0, animalClass: null, animalDominant: false, reason: "classifier-unavailable" };
  let handle: tf.Tensor3D | null = null;
  let batch: tf.Tensor4D | null = null;
  try {
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), LATENCY_CAP));
    const work = (async () => {
      const { model } = await load();
      /*
       * Node has no createImageBitmap. Decode with the same proven decoder the
       * rest of the pipeline uses, then hand the raw pixels to tfjs.
       */
      const raster = await decodeRgba(bytes);
      if (!raster) throw new Error("undecodable");
      handle = tf.browser.fromPixels({ data: raster.pixels, width: raster.width, height: raster.height }) as tf.Tensor3D;
      const [h, w] = handle.shape;
      const side = Math.min(h, w);
      const cropped = handle.slice([(h - side) >> 1, (w - side) >> 1, 0], [side, side, 3]);
      handle.dispose();
      handle = cropped as unknown as tf.Tensor3D;
      batch = tf.tidy(() => cropped.toFloat().expandDims(0).resizeBilinear([512, 512])) as tf.Tensor4D;
      const result = model.execute(batch, "tower_0/detections") as tf.Tensor;
      const raw = (await result.array()) as number[][] | number[][][];
      result.dispose();
      // Some builds return [1, N, 6]; others [N, 6].
      const rows: number[][] = (Array.isArray(raw[0]?.[0]) ? raw[0] : raw) as number[][];
      let topClass: string | null = null, topScore = 0, personScore = 0, animalScore = 0, animalClass: string | null = null;
      for (const row of rows.slice(0, 200)) {
        const [, , , , scoreRaw, indexRaw] = row;
        const score = Number(scoreRaw);
        const index = Number(indexRaw);
        if (!Number.isFinite(score) || !Number.isFinite(index)) continue;
        // Class ids are 1-based (0 is background); the row index is class - 1.
        const label = COCO_LABELS[Math.round(index) + 1] ?? "";
        if (score > topScore) { topScore = score; topClass = label; }
        if (label === "person" && score > personScore) personScore = score;
        if (ANIMALS.has(label) && score > animalScore) { animalScore = score; animalClass = label; }
      }
      return {
        ok: true, topClass, topScore, personScore, animalScore, animalClass,
        animalDominant: animalScore > 0.2 && animalScore >= personScore,
      } as ObjectEvidence;
    })();
    const outcome = await Promise.race([work, timeout]);
    return outcome ?? { ...empty, reason: "classifier-timeout" };
  } catch (error) {
    console.error("[human-object] classifier failed:", (error as Error)?.message ?? error);
    return empty;
  } finally {
    (handle as tf.Tensor | null)?.dispose();
    (batch as tf.Tensor | null)?.dispose();
  }
}
