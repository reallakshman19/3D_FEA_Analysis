# NX01–NX03 working queue
Baseline PR #3 exact 3df5ef40bcdd66140937ce9c69e1bcb6b98d5cc6.
- [ ] NX01 additive input/mesh provenance, invalidation, face revision witness; protect prior studies, no WASM identity inference.
- [ ] NX02 load/constraint export with explicit unsupported state, signed per-load wrench and support attribution limits, CCX/hand comparison.
- [ ] NX03 topology and named region binding audit, measured local refinement and convergence disposition, no inferred history.
- [ ] UI from blank + export/reopen, verified native replay/TS/Vitest/build/dist; WSL2/wasm-pack and any other unrun checks explicitly record.
No merge/deploy/default change. No source reference edits.

## Local checkpoint, 29 Dec
- 12 provenance/topology/convergence tests, 8 load/export checks, 5 architecture tests passed. Full pre-final suite 327/327 (then gravity control added). Native 83/83 tests (one separately ignored reference replay), local cloud Linux. Prior dist over budget fixed by lazy analysis inspector: 46 files, 231.6 KiB eager.
- CalculiX 2.21 actual exported Tet4 control initially rejected overlong CLOAD numeric format; shortening to 12 significant digits corrected parsing. Analytical free-node displacement 2.2507468148349776e-10 m; CCX 2.2507467582551353e-10 m, relative error 0.000002514%. This is a small direct control, not a blank UI benchmark.
- Local cloud spawned Chromium cannot create required process singleton socket even with isolated preview and escalation; actual normal user UI playback is now a hosted PR job. No UI acceptance claimed before receipts. Source-generated benchmarks and 62 native reference regression remain separately gated.
- Native support reactions added; existing shipped WASM unchanged in NX01–03; absent ownership rows explicitly NOT VERIFIED until rebuilt binary qualified. Actual loaded binary digest now recorded from its bytes; no claim that the shipped binary equals latest native source. True CAD operation-history auto-remap is deferred; changed persisted geometry triggers explicit stale/refuse and rebind instead. No engineering-authoritative release.
