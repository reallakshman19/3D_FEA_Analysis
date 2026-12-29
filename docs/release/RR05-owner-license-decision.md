# RR05 — release licensing preparation (owner decision required)

**Preparation only. No license is granted, changed, or approved by this document. No deployment.**
The existing Rust manifest and UI declare GPL-3.0-or-later, but the repository has no
root license file or complete corresponding-source distribution bundle. The UI
notice alone does not demonstrate compliance.

| Component | Observed version | Observed license / source |
|---|---|---|
| Gmsh WASM | @loumalouomega/gmsh-wasm 0.1.2 | Package LICENSE; GPL-2.0-or-later; investigate upstream exception scope and actual wrapper source. https://gmsh.info/#Licensing |
| Replicad | 0.20.5 | MIT package metadata and notices |
| Replicad OCCT wrapper | 0.20.2 | MIT wrapper; underlying OCCT LGPL-2.1 + OCCT exception; verify embedded OCCT version and source/build recipe |
| Three.js | 0.172.0 | MIT package metadata and notices |
| Rust FEA | current Cargo.lock | Existing Cargo.toml GPL-3.0-or-later; Rust transitive license/source inventory still required |

The adjacent npm inventory is derived from the lockfile, not proof of which
transitive components reach browser binaries. Unknown licenses remain open.
Before distribution, obtain and review the exact third-party notices, complete
Rust and JavaScript SBOM, generated Gmsh and OCCT source/build correspondence,
and every binary hash against the sealed artifact. Include the application
license text only after the owner confirms the desired licensing arrangement.
Keep private licensed source calculations and benchmark evidence out of public
artifacts; source code and independently authored synthetic fixtures may be
considered separately. Do not imply that a linking exception resolves all obligations.

Owner decision alternatives:
1. Confirm intended GPL-compatible open-source distribution, subject to legal
   review and complete corresponding source, notices, and provenance.
2. Retain a private development preview while obtaining commercial/alternative
   meshing and geometry licensing advice.
3. Hold release entirely.

RR05 remains an explicit release hold until the owner chooses and the actual
distribution inventory is verified. This is technical preparation, not legal advice.
