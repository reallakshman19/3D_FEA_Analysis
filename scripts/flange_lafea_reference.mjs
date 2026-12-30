// Reproduces the flange benchmark references ("published") in packages/flange-analysis/src/lafeaBenchmark.ts.
//   node scripts/flange_lafea_reference.mjs <path to an Advanced_Analysis checkout>
// "published": the case behind LAFEA-Empirical-WRC public/calculix/results.json#flange.
// "matched":   the same axisymmetric model without hub fillet and without the bolt-hole modulus
//              reduction, as the 3D kernel meshes it with both switched off. The hub section stays at the level
//              of the fillet top, so both references and the kernel report the same section.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const checkout = process.argv[2];
if (!checkout) throw new Error("Usage: node scripts/flange_lafea_reference.mjs <Advanced_Analysis checkout>");
const dir = resolve(checkout, "src/core/flange-axisymmetric");
const F = await import(pathToFileURL(resolve(dir, "index.js")).href);
const { extractFlangeResults } = await import(pathToFileURL(resolve(dir, "flange-results.js")).href);

const id = "WN-RF-NPS18-CL300";
const bore = F.pinnedPipeRows().find((r) => r.nps === "18" && r.schedule === "STD").idMm;
const boreBasis = F.BORE_SOURCES.PIPE_SCHEDULE_TEST_BORE;
const gasketOuter = F.flangeProfileFromPinnedRows(id, { bore, boreBasis }).gasket.sealingElementOd / 2;
const boltLoad = 2 * Math.PI * gasketOuter ** 2; // N, at P = 1 MPa
const loads = { pressure: 1, boltLoadSeating: boltLoad, boltLoadOperating: boltLoad };
const analyse = (options) => F.analyseFlange(id, { wallDivisions: 8, bore, boreBasis, loads, ...options });

/** Outer-surface sigma_z of the hub section at `level`, interpolated between the two mesh rows around it. */
function hubStressAtLevel(run, loadCase, level) {
  const { mesh } = run;
  const rowLevel = (j) => Math.min(...mesh.cells.get(`0,${j}`).nodeIds.map((n) => mesh.nodeMap.get(n).z));
  let above = mesh.idx.jTf;
  while (rowLevel(above) < level) above += 1;
  const at = (j) => extractFlangeResults(
    { ...mesh, hubFillet: { topLevel: rowLevel(j) }, idx: { ...mesh.idx, jFilletTop: j } }, run.built.model, loadCase,
  ).hubLargeEnd.outerSurface;
  const [z0, z1] = [rowLevel(above - 1), rowLevel(above)];
  return at(above - 1) + ((at(above) - at(above - 1)) * (level - z0)) / (z1 - z0);
}

const published = analyse({});
const matched = analyse({ holeTreatment: "SOLID_RING", hubFilletRadius: 0 });
const level = published.mesh.hubFillet.topLevel;
const row = (sh, r) => ({
  shLargeEndOuterMpa: +sh.toFixed(3),
  srHubOdFaceMpa: +r.ringRadialAtHub.faceSurface.toFixed(3),
  stBoreFaceMpa: +r.boreHoop.atStart.toFixed(3),
  ringRotationDeg: +r.ringRotationDeg.toFixed(6),
});
for (const loadCase of ["BOLT_UP", "OPERATING"]) {
  const lc = matched.result.loadCaseResults.find((c) => c.loadCaseId === loadCase);
  console.log(loadCase, {
    published: row(published.results[loadCase].hubLargeEnd.outerSurface, published.results[loadCase]),
    matched: row(hubStressAtLevel(matched, lc, level), matched.results[loadCase]),
  });
}
