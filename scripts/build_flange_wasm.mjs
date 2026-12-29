// Rebuilds packages/flange-analysis/src/wasm-pkg from crates/fea-kernel-rs.
// Needs the wasm32-unknown-unknown target and a wasm-bindgen CLI of the version in Cargo.lock.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const crate = join(root, "crates/fea-kernel-rs");
const targetDir = join(crate, "target/flange-wasm");
const bindgen = process.env.WASM_BINDGEN ?? "wasm-bindgen";

function run(command, args, options = {}) {
  const p = spawnSync(command, args, { cwd: crate, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...options });
  if (p.status !== 0) throw new Error(`${command} failed: ${p.error?.message ?? `exit ${p.status}`}`);
  return p.stdout.trim();
}

const lock = readFileSync(join(crate, "Cargo.lock"), "utf8");
const wanted = /name = "wasm-bindgen"\r?\nversion = "([^"]+)"/.exec(lock)[1];
const found = run(bindgen, ["--version"]).split(" ")[1];
if (found !== wanted) throw new Error(`wasm-bindgen CLI is ${found}; Cargo.lock needs ${wanted}`);

// Single-threaded build: replaces the shared-memory flags in .cargo/config.toml.
run("cargo", ["build", "--release", "--locked", "--features", "wasm", "--target", "wasm32-unknown-unknown", "--target-dir", targetDir], {
  env: { ...process.env, RUSTFLAGS: "-C target-feature=+simd128" },
});
run(bindgen, [
  "--target", "web", "--out-name", "flange_kernel_rs",
  "--out-dir", join(root, "packages/flange-analysis/src/wasm-pkg"),
  join(targetDir, "wasm32-unknown-unknown/release/fea_kernel_rs.wasm"),
]);
console.log("Rebuilt packages/flange-analysis/src/wasm-pkg");
