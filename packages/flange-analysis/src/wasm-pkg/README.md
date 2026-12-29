# Flange kernel WASM package

Generated from `crates/fea-kernel-rs`: single-threaded, SIMD128, `wasm` feature. Do not edit by hand.
Rebuild it after any change to the crate:

```bash
node scripts/build_flange_wasm.mjs
```

The script needs the `wasm32-unknown-unknown` Rust target and the `wasm-bindgen` CLI in the version
pinned by `Cargo.lock`. Set `WASM_BINDGEN` to use a CLI that is not on `PATH`.
