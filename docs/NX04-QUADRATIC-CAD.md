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
