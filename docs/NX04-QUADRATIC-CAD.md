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
