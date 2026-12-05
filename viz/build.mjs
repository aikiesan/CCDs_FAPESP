// Compila viz/src/pages/*.ts em módulos ESM em viz/js/ (D3 incluído; MapLibre vem do CDN).
// Uso: node build.mjs          → build único e minificado
//      node build.mjs --watch  → recompila a cada alteração, com sourcemaps
import { rmSync, readdirSync } from "node:fs";
import { context, build } from "esbuild";

const watch = process.argv.includes("--watch");
const entryPoints = readdirSync("src/pages")
  .filter((f) => f.endsWith(".ts"))
  .map((f) => `src/pages/${f}`);

rmSync("js", { recursive: true, force: true });

const options = {
  entryPoints,
  outdir: "js",
  bundle: true,
  splitting: true,
  format: "esm",
  target: "es2022",
  chunkNames: "chunks/[name]-[hash]",
  minify: !watch,
  sourcemap: watch ? "linked" : false,
  legalComments: "none",
  logLevel: "info",
};

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
  console.log("Observando viz/src/ (Ctrl+C para sair)");
} else {
  await build(options);
}
