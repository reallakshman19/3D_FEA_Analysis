# Wave 10 whole-exterior boundary refinement checkpoint

The new audit records actual external Tri6 midside movement during Jacobian healing per exterior mesh surface, with the worst original and displaced position, incident element edge, and a source-derived minimum wall thickness/radius screen. Positive determinants and accurate load-cap geometry do not establish whole-solid geometry fidelity. This screen measures healing movement, not exact CAD distance.

The user-facing advisor proposes one bounded zone at the measured physical location; it keeps global settings unchanged and refuses stale/overlapping or resource-limited proposals. One larger paired trial exceeded the browser memory budget and was retained as a refusal. A bounded retry reduced maximum measured exterior motion, but still exceeded the predeclared geometry-motion threshold and did not establish acceptable signed flexibility. No solver coefficient, convergence tolerance or default was tuned. The engineering result remains held.

Both TypeScript gates, 161 Vitest tests, strict architecture and static dist budget pass locally (246.4 KB Brotli). Source and private benchmark receipts are excluded from this repository. Final shell regression and whole-body geometry/source convergence are separate pending qualification activities. This is a draft checkpoint, not a release.
