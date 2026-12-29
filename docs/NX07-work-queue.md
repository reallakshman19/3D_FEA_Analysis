# NX07 — engineering-source qualification
Exact NX06 basis PR #7 tree 60c7f040fab733e08c1efe6dc747597b74450efe.
- [x] Audit addon #08: source labels are not source verification; no raw addon code reused.
- [x] Public equation/benchmark source: LANL STD-342-100 ADMIN-4 Rev 1 (2015), pages 15–16 (documented historical nominal straight pipe case), and Fermilab USPAS 2017 lecture p.106 explicitly cites B31.3-2006 clause 304.1.2; public URLs: https://engstandards.lanl.gov/esm/pressure_safety/ADMIN-4-R1.pdf#page=16 and https://uspas.fnal.gov/materials/17NIU/Mechanical%20Engineering.pdf#page=106 . Do not infer 2022/2024 verification.
- [x] Implement explicit input/attestation, loadable public arithmetic example, strict domain and units; never global compliance pass.
- [x] Hide legacy automatic pressure/allowable PASS or code utilization on uncertified defaults; link current CAD to independent screening; do not misapply pipe formula to bends/reducers or vessel head.
- [x] Implement clause register and owner-entered demand vs limit arithmetic, no unsupported clause implementation. Keep B31J k, i, SSI distinct; SCL not automatic stress classification.
- [ ] Test actual blank browser CAD, public numerical example and adverse/missing/stale inputs. Preserve exact 62/62, 10 NX06 and all prior gates.
- [ ] Model 33 and non-equivalent physical holds: pinned table k values available; original EPRI matched fixture/outputs and physical convergence not verified. Actual hosted diagnostic planned; retain explicit holds, no tuning or fabricated references.
- [ ] Draft PR, private evidence with SHA, no merge/default changes.
