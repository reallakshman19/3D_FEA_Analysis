# Development checkpoint — Wave 10 (2026-12-28)

**Draft only. Engineering release is withheld.** This is an in-progress preservation snapshot, not a final verification certificate. Original project source was copied byte-for-byte apart from the repository README banner and omission of the generated WASM package ignore-all marker. Local model files, benchmark evidence, private working instructions, source archives, dependency caches, output decks and private source access links are intentionally excluded from the public repository. Independent raw evidence remains in the authorized private/local evidence workspace.

## Current engineering status

- Waves 0–9 source enhancements are included in the current code snapshot. Wave 10 is ongoing; Waves 11–16 have not started.
- Wave 10 original WRC/LAFEA source: 46 fixtures (23 source-supported geometries, one-/both-end fixtures) and 138 signed k values.
- General Shell: 138/138 numerical load-case results in baseline plus corrected replay, 12 previously refused BR9/10 physical annular-end classifications corrected. Actual 18/18 prior pilot numerical/mesh/recovery receipts reproduced exactly; 108 remaining prior numeric cases require final-build regression. All initial 138 and 12 corrected model reopens verified.
- Independent CalculiX 2.21 S8R: 46/46 actual source fixtures and 138 signed results; 121/138 shell k values within 10%, every rounded actual cap rotation within 3.881%. Relative flexibility residuals can amplify small cap-rotation discrepancies; these are retained as strict holds, not converted into passes.
- Physical Tet10: 23/23 different geometries solved the first source load case after four bounded alternative mesh attempts; original four memory-limit refusals remain documented. Further 115 source-mode fixtures, physical source reference and convergence checks are pending. Four independent geometry-audited C3D20R physical controls at two mesh levels have maximum 0.383% source convergence change; four ML candidate comparisons differ by 2.33–6.78% versus the fine geometry-audited physical reference. Shell and physical-solid results are not interchangeable.
- New physical cap geometry audit compares annular area, radial/plane error and before/after-healing boundary motion independently of determinant validity. The actual BR6 local cap refinement was applied through the visible advisor, reducing area error from 13.7918% to 0.0000037%, with 29,393 certified quadratic elements and 2.064 mm local P90. Other whole-body geometry, accuracy and recovery checks remain held; no code-fatigue or structural release claim.
- Validation of the exact current pre-snapshot build: both TypeScript checks, 159/159 Vitest tests including strict dependency DAG and LOC rules, Vite build, static dist gate (22 assets; eager entry 249.5 KB Brotli), and actual served asset matching. Earlier same-wave Rust/WASM release check was validated with unchanged native code. Hosted CI for this new snapshot is not yet claimed.

## Reproducible developer checks

```sh
npm ci
npm run typecheck:src
npm run typecheck:test
npm test
npm run build
npm run check:dist
```

The source tree includes the current compiled WebAssembly wrapper and kernel binary to support browser builds. Rebuild the Rust kernel against the repository-selected nightly toolchain and run native tests using the Rust crate instructions. No production deployment workflow is included.

## Open holds

Physical source reference expansion, all remaining physical load cases, exact final shell regression, model reopens after final refinement, source stress station/convergence, whole-solid boundary fidelity and residual amplification. No automatic merge, release, safety acceptance or solver-default change.
