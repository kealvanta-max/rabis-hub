#!/usr/bin/env node
/**
 * Copy the tiny tfjs WASM kernels (not Human's full ~30 MB model pack) beside
 * the CenterNet assets so the object cross-check runs offline and is traced
 * into the /api/upload function.
 */
import fs from "node:fs";
import path from "node:path";

const source = path.join(process.cwd(), "node_modules", "@tensorflow", "tfjs-backend-wasm", "dist");
const target = path.join(process.cwd(), "public", "kyc", "tfjs");
if (!fs.existsSync(source)) {
  console.log("[vendor-tfjs-wasm] backend not installed; skipping");
  process.exit(0);
}
fs.mkdirSync(target, { recursive: true });
let copied = 0;
for (const name of fs.readdirSync(source)) {
  if (/^tfjs-backend-wasm.*\.(wasm|js)$/.test(name)) {
    fs.copyFileSync(path.join(source, name), path.join(target, name));
    copied += 1;
  }
}
console.log(`[vendor-tfjs-wasm] ${copied} kernel files ready in public/kyc/tfjs`);
