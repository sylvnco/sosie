// Copies the in-browser face model (@vladmandic/human) into public/vendor/human so the
// browser can load it lazily, without bundling 3 MB of TensorFlow.js into the app.
// Runs on `pnpm install` (postinstall). Only the three models Sosie uses are copied:
// blazeface (detector), facemesh (landmarks + head pose), faceres (identity embedding).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = path.join(root, "node_modules/@vladmandic/human");
const out = path.join(root, "public/vendor/human");

if (!fs.existsSync(pkg)) {
  console.log("copy-vendor: @vladmandic/human not installed, skipped");
  process.exit(0);
}
fs.mkdirSync(path.join(out, "models"), { recursive: true });
fs.copyFileSync(path.join(pkg, "dist/human.esm.js"), path.join(out, "human.esm.js"));
for (const model of ["blazeface", "facemesh", "faceres"]) {
  for (const ext of ["json", "bin"]) {
    fs.copyFileSync(path.join(pkg, "models", `${model}.${ext}`), path.join(out, "models", `${model}.${ext}`));
  }
}
console.log("copy-vendor: face model copied to public/vendor/human");
