# NX06 — bounded bonded interfaces (draft)
Baseline: NX05 PR #6 exact tree e755dbcd81f26ca1b6a2d983956aeae6e3d5e07d.
Treat beam cut actions as prescribed resultants, not as a coupled beam finite element.
Perfect bond is not friction, weld assessment or contact. No default changes.
Addon #08 contains transfer and multibody concepts but no license or standalone
qualification receipt; do not copy code. Use original implementation with existing
quadratic transformation and independent reference replay.
- [x] Assess addon and select bounded mechanics: exact work/force/moment conservation,
  sparse constraint elimination, explicit material per body, no silent gap repair.
- [x] Implement two independently authored CAD boxes, matching planar section, independently
  meshed Hex20R; Q8 projected master/slave interpolation on nested trace grids; reject gap/overlap and nonnested mesh.
- [x] Implement six signed end section resultants; display actual applied and support wrench;
  no substitution of resultants for coupled beam stiffness.
- [ ] Qualify bimaterial axial analytic patch, unequal meshes/master-swap, gap and adverse
  geometry, sign reversal, independent CalculiX deck.
- [ ] Actual blank UI geometry authoring, native/WASM parity, source 62/62 invariant,
  build/dist/DAG, private evidence, draft PR only.

Local focused checks: five NX06 Vitest assertions groups, whole prior+new suite 358/358 on intermediate build. Native/WASM/CCX numerical claims await exact-head hosted execution. Local Chromium executable and Rust toolchain unavailable; no simulated pass.
