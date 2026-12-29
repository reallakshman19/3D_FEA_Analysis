# NX04 bounded quadratic swept CAD bridge
Base: PR4 461659a. Tet4/Tet10 and 5-DOF shell routes/defaults unchanged.

## Work queue / acceptance
- [x] Separate typed mixed element transport; exact actual Gmsh WASM 0.1.2 reference-coordinate ordering test, reject complete variants.
- [x] Canonical parametric straight pipe sweep (full annulus only); shared actual midside nodes, opposite face orientation, connected incidence, explicit four CAD face tags, CAD BRep volume/centroid/envelope/area witness.
- [x] UI entry point for authored spool, explicit external torsion benchmark; no substitution of study actions, no browser result claim.
- [ ] Actual blank UI export, three meshes, independent CalculiX 2.21 and native Rust replay of exact same physical input. Signed torque and reaction, analytic twist within 5%, same-mesh nodal discrepancy <=1%. Retain failures.
- [ ] Held: arbitrary CAD topology partitioning / shoe/trunnion, native physical volume Jacobians and stress convergence beyond quadrature screen; actual rebuilt WASM integration and viewport postprocessing. No claim of generic brick meshing or design qualification.
- [ ] Preserve exact 62 pinned native references, architecture, builds and existing browser tests.

The structured swept mesh is generated in Rust/CalculiX order from the exact supported authored profile, not falsely described as Gmsh-generated Hex20 mesh. Gmsh imports actual lossless CAD to verify physical solid and boundary membership. Runtime ordering receipt is a future direct-Gmsh bridge witness. A separate explicit payload prevents any accidental Tet stride interpretation. The cap torque is an independent benchmark traction, not a rigid reference coupling or code check.

## Verified straight pipe checkpoint
Exact PR5 head 0fedc2c85720cad7f6031966f50e8472a8f380c7 workflow 52514665149: actual UI authored ID160/OD200/L1000 mm, four physical mesh runs (128 all-Hex; mixed 108 / 192 / 864). Independent CCX 2.21 and native exact-deck replay, maximum twist error 0.04257%, same-mesh max nodal error 0.000358%, last mixed twist change 0.01148%, max signed midspan Gauss shear difference normalized by analytical outer stress 0.18464%. Quadrature volume error max 0.01554%; sampled Jacobians positive, not full-cell proof. After readback error in prior run, bounded formatted numeric cards now verified. No additional straight pipe tuning warranted.

## Direct Gmsh block preflight
- [x] Actual OCC box/prism BRep re-import direct Gmsh mesh, exact all exterior CAD surface bindings, reject cylinder seam/unsupported volume; unit test.
- [ ] Actual blank UI box plus padded Type E shoe and wrapped EX trunnion geometry. For complex single fused CAD, report actual face/edge/corner counts; explicit partition requirement; no substitute Tet mesh.
- [ ] Physical partition of complex joined solids, conforming through-wall junction blocks, independent signed load/station and genuine source equivalence. Native source-expanded constraints (shoe 489 knots, EX 192 knots) do not establish physical CAD agreement. Benchmark 20 source quantities remains open.

## Actual Type E W physical witness (not shell-expanded)
PR5 abadf37 / CI 52516872716: blank UI model, direct CAD preflight verified one fused solid with 22 faces, 36 corners and 54 edges, measured full volume 0.009469114450434267 m³. Physical mapped quarter partition then generated 834/2462/4212 cells with actual trimmed gauge bindings. Historical outside-pad source W:gussetEnd:out -0.8507831762031859 MPa, not centered pad shell-style -0.733504. Native -0.838153/-0.824375/-0.861880 MPa and matching CalculiX; fine source error 1.304%, same-mesh stress 0.00372%, signed reaction ±250N quarter, volume error 0.000073%. Last change 4.55%: HOLD convergence, not a qualified result. Local gauge grid refinement proposed because near station varies while far station is stable; do not tune to source number. Exact private evidence kept outside repository.

## Wrapped trunnion EX
- [x] Mapped seam/core/annular/saddle-ring/standing-tube quarter topology and gauge node binding units. Three planned levels 626/1073/2100 cells.
- [ ] Actual CAD check on full joined model with outside-pad volume increment and edge deviation (0.5 mm geometry screen) and four trimmed source gauge bindings.
- [ ] Actual FA quarter rigid-cap load and native/CalculiX same deck; compare historical solid FA Cu=+0.10970981426358344 MPa and Cl=-0.04554609491172773 MPa, <5% each, last change <=3%. Actual source pinned solid/run.mjs uses outside pad, no weld bead and independent physical solid.
- [ ] Other W/WL/WC/ML/MC/MT and original 20 expanded source quantities are not yet physical CAD qualified. No contact, fatigue, code, arbitrary CAD or WASM production solve claim.

## Gauge-refined physical W closure (860c5b)
Actual fourth mesh 4432 cells/23653 nodes, -0.860211 MPa versus historical -0.850783 MPa; 1.1081% source error, 0.003577% same-mesh CCX difference and final gauge refinement change 0.193604%. This one physical W signed gauge is qualified in this bounded source fixture. Wrapped EX actual CAD volume 0.028429630236229488 m³ vs analytic mapped 0.028429794306936915 m³; initial envelope guard refused. Investigate actual geometric witness; no solve or acceptance for EX so far. Exact CAD outer edge tolerance unchanged.
