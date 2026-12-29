import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const crossOriginIsolation: Plugin = {
  name: "g3d-cross-origin-isolation",
  configureServer(server) {
    server.middlewares.use((_req, res, next) => {
      res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
      res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
      next();
    });
  },
  configurePreviewServer(server) {
    server.middlewares.use((_req, res, next) => {
      res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
      res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
      next();
    });
  },
};

const gitIdentity = (ref: string) => {
  try { return execFileSync("git", ["rev-parse", ref], {cwd: __dirname, encoding:"utf8"}).trim(); }
  catch { return "unverified"; }
};
const sourceCommit = gitIdentity("HEAD"), sourceTree = gitIdentity("HEAD^{tree}");
const versionedServiceWorker: Plugin = {
  name:"g3d-versioned-service-worker", apply:"build",
  closeBundle() {
    const path = resolve(__dirname,"dist/sw.js");
    writeFileSync(path,readFileSync(path,"utf8").replace("__G3D_BUILD_VERSION__",sourceCommit+"-"+sourceTree));
  },
};
export default defineConfig({
  base: "./",
  plugins: [react(), crossOriginIsolation, versionedServiceWorker],
  define: { "__G3D_SOURCE_COMMIT__": JSON.stringify(sourceCommit), "__G3D_SOURCE_TREE__": JSON.stringify(sourceTree) },
  resolve: {
    alias: {
      "@g3d/core-contracts": resolve(__dirname, "../../packages/core-contracts/src/index.ts"),
      "@g3d/viewport-gpu": resolve(__dirname, "../../packages/viewport-gpu/src/index.ts"),
      "@g3d/kernel-occt": resolve(__dirname, "../../packages/kernel-occt/src/index.ts"),
      "@g3d/mesher-gmsh": resolve(__dirname, "../../packages/mesher-gmsh/src/index.ts"),
      "@g3d/solver-fea": resolve(__dirname, "../../packages/solver-fea/src/index.ts"),
      "@g3d/exporter-fea": resolve(__dirname, "../../packages/exporter-fea/src/index.ts"),
      "@g3d/flange-analysis": resolve(__dirname, "../../packages/flange-analysis/src/index.ts"),
    },
  },
  optimizeDeps: {
    exclude: ["replicad-opencascadejs", "@loumalouomega/gmsh-wasm"],
  },
  worker: { format: "es" },
  build: {
    target: "es2022",
    outDir: "dist",
    assetsDir: "assets",
    assetsInlineLimit: 0,
  },
});
