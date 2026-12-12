import { build } from "esbuild";
import { cpSync, mkdirSync } from "node:fs";

mkdirSync("dist/main", { recursive: true });
mkdirSync("dist/renderer", { recursive: true });
mkdirSync("dist/test", { recursive: true });

await Promise.all([
  build({
    entryPoints: ["src/main/main.ts", "src/main/preload.ts"],
    outdir: "dist/main",
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    external: ["electron", "androidtv-remote"],
    sourcemap: false,
  }),
  build({
    entryPoints: ["src/renderer/app.ts"],
    outfile: "dist/renderer/app.js",
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "chrome132",
    sourcemap: false,
  }),
  build({
    entryPoints: ["src/test/selftest.ts"],
    outfile: "dist/test/selftest.js",
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    external: ["androidtv-remote"],
    sourcemap: false,
  }),
]);

cpSync("src/renderer/index.html", "dist/renderer/index.html");
cpSync("src/renderer/styles.css", "dist/renderer/styles.css");
cpSync("assets", "dist/assets", { recursive: true });
console.log("Build complete.");
