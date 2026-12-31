import {nominalYieldPa,studyTargetMaterial} from "./materialLibrary";
import {shoeLoadReport,trunnionLoadReport} from "./shoeLoadReport";
import {shoeResultKey,bucklingMethodLabel,analysisInputSha,analysisMeshSha,engineeringFreshness,normalizeAnalysisStudy,type Freshness} from "@g3d/core-contracts";
import type {
  FeaResultPayload,
  FeaStudySpec,
  Generic3dDocument,
  ModalResultPayload,
  StressLinearizationPayload,
  ThermalResultPayload,
  VolumeMeshPayload,
} from "@g3d/core-contracts";
import type { PinnedFeaProbe } from "@g3d/viewport-gpu";

export interface EngineeringReportInput {
  doc: Generic3dDocument;
  study: FeaStudySpec;
  mesh: VolumeMeshPayload | null;
  staticResult: FeaResultPayload | null;
  modalResult: ModalResultPayload | null;
  thermalResult: ThermalResultPayload | null;
  linearization: StressLinearizationPayload | null;
  pinnedProbes: readonly PinnedFeaProbe[];
  freshness?: Freshness;
}

function esc(raw: string | number): string {
  return String(raw)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function buildEngineeringReportHtml(input: EngineeringReportInput): string {
  const { doc, study, mesh, staticResult, modalResult, thermalResult, linearization, pinnedProbes } = input;
  const mat = studyTargetMaterial(doc,study);
  const nominalYield = nominalYieldPa(mat), receipt=mesh?.engineeringReceipt;
  const targets=normalizeAnalysisStudy(doc,study).targetNodeIds;
  const target=doc.nodes[targets[0]];
  const eng = mat?.engineering;
  const eq = staticResult?.equilibriumAudit;
  const wrc = staticResult?.wrcBenchmark;

  const wrcRows = wrc
    ? wrc.rows
        .map(
          (r) =>
            `<tr><td>${esc(r.location)}</td><td>${r.wrcSiMpa !== undefined ? r.wrcSiMpa.toFixed(2) : "—"}</td>` +
            `<td>${r.feSiMpa.toFixed(2)}</td><td>${r.ratio !== null && r.ratio !== undefined ? `${r.ratio.toFixed(3)}×` : "—"}</td>` +
            `<td>${r.feCircMpa.toFixed(2)} / ${r.feLongMpa.toFixed(2)} / ${r.feShearMpa.toFixed(2)} MPa</td></tr>`
        )
        .join("")
    : "";

  const modalRows = modalResult
    ? modalResult.modes
        .map(
          (m,i) => modalResult.buckling?`<tr><td>${m.modeIndex}</td><td>${modalResult.buckling.pressuresMpa[i].toFixed(6)}</td><td>${modalResult.buckling.factors[i].toFixed(6)}</td><td>${modalResult.buckling.lobes[i]} / ${modalResult.buckling.residuals[i].toExponential(3)}</td></tr>`:
            `<tr><td>${m.modeIndex}</td><td>${m.frequencyHz.toFixed(3)}</td><td>${m.omegaRadS.toFixed(2)}</td>` +
            `<td>${(m.effectiveMassRatio[0] * 100).toFixed(1)}% / ${(m.effectiveMassRatio[1] * 100).toFixed(1)}% / ${(m.effectiveMassRatio[2] * 100).toFixed(1)}%</td></tr>`
        )
        .join("")
    : "";

  const probeRows = pinnedProbes
    .map(
      (p) =>
        `<tr><td>${esc(p.label)}</td><td>#${p.elementId}</td><td>${(p.vonMisesPa / 1e6).toFixed(2)} MPa</td>` +
        `<td>${(p.displacementMagM * 1000).toFixed(4)} mm</td><td>${nominalYield===null?"HELD":p.safetyFactor.toFixed(2)+"×"}</td><td>${p.elementQuality.toFixed(3)}</td></tr>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Engineering Report — ${esc(doc.name)} (${esc(study.name)})</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 28px; line-height: 1.45; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.05em; color: #334155; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin-top: 22px; }
  .meta { color: #475569; font-size: 12px; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 8px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
  th { background: #f1f5f9; font-weight: 600; }
  .mono { font-family: ui-monospace, SFMono-Regular, monospace; }
  .badge { display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: 600; background: #e2e8f0; }
  @media print { body { margin: 12mm; } }
</style>
</head>
<body>
  <h1>Engineering Simulation Report</h1>
  <p style="color:#9a3412;font-weight:bold">DEVELOPMENT PREVIEW ONLY · Engineering approval and code compliance UNVERIFIED.</p>
  <p>Target body: ${esc(target?.name??"Unassigned")} (${esc(targets.join(", "))}); material identity: ${esc(mat?.id??"unassigned")}. Strength values are nominal inputs only.</p>
  <h2>Analysis receipt</h2><p>Input/mesh/kernel identity: ${esc(input.freshness??"not_verified")} (identity check is not engineering qualification).</p><table><tr><th>Study ID</th><td>${esc(study.id)}</td></tr><tr><th>Input SHA-256</th><td>${esc(receipt?.inputSha256??"NOT VERIFIED")}</td></tr><tr><th>Mesh SHA-256</th><td>${esc(receipt?.meshSha256??"NOT VERIFIED")}</td></tr><tr><th>Kernel WASM SHA-256</th><td>${esc(receipt?.wasmSha256??"NOT VERIFIED")}</td></tr><tr><th>Formulation</th><td>${esc(receipt?.formulation??"NOT VERIFIED")}</td></tr></table>
  <div class="meta">
    Model: <strong>${esc(doc.name)}</strong> · Study: <strong>${esc(study.name)}</strong> · Type: <span class="badge">${esc(study.analysisType)}</span> · Generated: ${esc(new Date().toISOString())}
  </div>

  <h2>1. Material &amp; Domain Properties</h2>
  <table>
    <tr><th>Material</th><th>Young's Modulus</th><th>Poisson's Ratio</th><th>Density</th><th>Nominal yield input (not allowable)</th><th>Conductivity</th></tr>
    <tr>
      <td>${esc(mat?.name ?? "Unassigned")}${eng?.isAnisotropicFdm ? ` (FDM ×${((eng.zAxisStrengthFactor ?? 0.65) * 100).toFixed(0)}%)` : ""}</td>
      <td class="mono">${eng ? `${(eng.youngsModulusPa / 1e9).toFixed(2)} GPa` : "—"}</td>
      <td class="mono">${eng ? eng.poissonsRatio.toFixed(3) : "—"}</td>
      <td class="mono">${eng ? `${eng.densityKgM3} kg/m³` : "—"}</td>
      <td class="mono">${nominalYield===null?"HELD — elastic only / unknown":(nominalYield/1e6).toFixed(1)+" MPa"}</td>
      <td class="mono">${eng?.thermalConductivityWmK ? `${eng.thermalConductivityWmK} W/m·K` : "—"}</td>
    </tr>
  </table>

  ${mesh ? `<h2>2. Mesh Quality Audit (${esc(mesh.elementType.toUpperCase())})</h2>
  <table>
    <tr><th>Elements</th><th>Nodes</th><th>Min corner scaled Jacobian / Tri3 shape</th><th>Max Aspect Ratio</th><th>Inverted Elements</th></tr>
    <tr class="mono">
      <td>${mesh.qualityStats.elementCount.toLocaleString()}</td>
      <td>${mesh.qualityStats.nodeCount.toLocaleString()}</td>
      <td>${mesh.qualityStats.minScaledJacobian.toFixed(4)}</td>
      <td>${mesh.qualityStats.maxAspectRatio.toFixed(2)}</td>
      <td>${mesh.qualityStats.invertedElementCount}</td>
    </tr>
  </table>${mesh.qualityStats.tet10JacobianAudit?`<p>Quadratic determinant certificate: ${mesh.qualityStats.tet10JacobianAudit.certified} certified; ${mesh.qualityStats.tet10JacobianAudit.invalid} invalid; ${mesh.qualityStats.tet10JacobianAudit.unresolved} unresolved; ${mesh.qualityStats.tet10JacobianAudit.healedElementPasses??0} healing passes. Corner shape is separate from quadratic validity.</p>`:""}` : ""}

  ${mesh?.qualityStats.branchCapGeometryAudit?`<p>Physical cap annulus screen: ${esc(mesh.qualityStats.branchCapGeometryAudit.status)}; expected area ${(mesh.qualityStats.branchCapGeometryAudit.expectedAreaM2*1e6).toFixed(3)} mm²; actual area ${mesh.qualityStats.branchCapGeometryAudit.actualAreaM2===null?"not measured":(mesh.qualityStats.branchCapGeometryAudit.actualAreaM2*1e6).toFixed(3)} mm²; error ${mesh.qualityStats.branchCapGeometryAudit.areaErrorPct?.toFixed(2)??"unknown"}%. Before healing error ${mesh.qualityStats.branchCapGeometryAudit.preHealingAreaErrorPct?.toFixed(2)??"unknown"}%. ${esc(mesh.qualityStats.branchCapGeometryAudit.reason)}</p>`:""}
  ${mesh?.meshZoneAudit?.length?`<h3>Local mesh refinement zones</h3><p>Measured corner-edge lengths inside each named 3D zone. Resolved refers to mesh size only, not stress convergence.</p><table><tr><th>Zone</th><th>Target (mm)</th><th>Elements</th><th>p90 edge (mm)</th><th>Max edge (mm)</th><th>Local min quality</th><th>Disposition</th></tr>${mesh.meshZoneAudit.map(z=>`<tr><td>${esc(z.name)}</td><td>${(z.requestedSizeM*1000).toFixed(3)}</td><td>${z.elements}</td><td>${z.edgeP90M===null?"—":(z.edgeP90M*1000).toFixed(3)}</td><td>${z.edgeMaxM===null?"—":(z.edgeMaxM*1000).toFixed(3)}</td><td>${z.minShape===null?"—":z.minShape.toFixed(4)}</td><td>${study.meshSettings.refinementZones?.some(v=>JSON.stringify(v)===z.zoneKey)?esc(z.status):"STALE — remesh"}</td></tr>`).join("")}</table>`:""}
  ${staticResult ? `<h2>3. Linear Static Elasticity &amp; Equilibrium Audit</h2>
  <table>
    <tr><th>Solver</th><th>DOFs</th><th>Max Von Mises</th><th>Max Displacement</th><th>Nominal yield ratio (not code)</th><th>Solve Time</th></tr>
    <tr class="mono">
      <td>${esc(staticResult.solverUsed)}</td>
      <td>${staticResult.dofCount.toLocaleString()}</td>
      <td>${(staticResult.maxVonMisesPa / 1e6).toFixed(3)} MPa</td>
      <td>${(staticResult.maxDisplacementM * 1000).toFixed(4)} mm</td>
      <td>${nominalYield===null?"HELD":staticResult.minSafetyFactor.toFixed(2)+"×"}</td>
      <td>${staticResult.solveTimeMs} ms</td>
    </tr>
  </table>
  ${eq ? `<table>
    <tr><th>Force Balance Rel. Error</th><th>Moment Balance Rel. Error</th><th>Max Stress Discontinuity</th><th>Mean Discontinuity Ratio</th></tr>
    <tr class="mono">
      <td>${(eq.forceBalanceRelError * 100).toExponential(2)}%</td>
      <td>${(eq.momentBalanceRelError * 100).toExponential(2)}%</td>
      <td>${(eq.maxStressDiscontinuityPa / 1e6).toFixed(3)} MPa</td>
      <td>${(eq.meanStressDiscontinuityRatio * 100).toFixed(2)}%</td>
    </tr>
  </table>` : ""}` : ""}

  ${wrc ? `<h2>3B. WRC 537 vs 5-DOF Shell FE Cross-Check (${esc(wrc.wrcTier)})</h2>
  <p class="meta">Rm=${(wrc.shellRmM * 1000).toFixed(1)} mm · T=${(wrc.shellThickM * 1000).toFixed(1)} mm · γ=${wrc.gamma.toFixed(1)} · β=${wrc.beta.toFixed(3)} · GCI=${esc(wrc.convergenceWord ?? "—")} ${wrc.convergenceGciPct != null ? `(${wrc.convergenceGciPct.toFixed(2)}%)` : ""}</p>
  <table>
    <tr><th>Location</th><th>WRC 537 SI (MPa)</th><th>Shell FE SI (MPa)</th><th>FE / WRC</th><th>FE (Circ / Long / Shear)</th></tr>
    ${wrcRows}
  </table>` : ""}

  ${staticResult?.trunnionHotspotResult&&staticResult.trunnionHotspotResult.key===JSON.stringify(study.trunnionHotspot)?`<h2>3C. Provisional signed trunnion hot spots (${esc(staticResult.trunnionHotspotResult.method)})</h2>${trunnionLoadReport(study.trunnionHotspot,staticResult.trunnionHotspotResult)}<table><tr><th>Point</th><th>0.4t MPa</th><th>1.0t MPa</th><th>Toe MPa</th></tr>${staticResult.trunnionHotspotResult.rows.map(q=>`<tr><td>${esc(q.location)}</td>${q.samples.map(s=>`<td>${s?.stressMpa.toFixed(5)??"Held"}</td>`).join("")}<td>${q.hotSpotMpa?.toFixed(5)??"Held"}</td></tr>`).join("")}</table>`:""}
  ${staticResult?.shoeStudyResult&&staticResult.shoeStudyResult.key===shoeResultKey(study)?`<h2>3D. Provisional signed shoe hot spots (${esc(staticResult.shoeStudyResult.method)})</h2>${shoeLoadReport(study.shoeStudy,staticResult.shoeStudyResult)}<p>No weld-resolved qualification. Missing physical reference stations remain held.</p><table><tr><th>Point</th><th>0.4t MPa</th><th>1.0t MPa</th><th>Total toe MPa</th><th>Local toe MPa</th><th>Local section MPa</th></tr>${(staticResult.shoeStudyResult.hotSpots??[]).map(r=>`<tr><td>${esc(r.id+" "+r.face)}</td>${r.samples.map(s=>`<td>${s?.stressMpa.toFixed(6)??"Held"}${s?.surfaceGapM!==undefined?` (gap ${(s.surfaceGapM*1000).toFixed(4)} mm)`:""}</td>`).join("")}<td>${r.hotSpotMpa?.toFixed(6)??"Held"}</td><td>${r.localHotSpotMpa?.toFixed(6)??"Held"}</td><td>${r.sectionLocalMpa?.toFixed(6)??"Held"}</td></tr>`).join("")}</table>`:""}
  ${modalResult ? `<h2>4. ${modalResult.buckling?"Linear buckling, "+esc(bucklingMethodLabel(modalResult.buckling)):"Natural Frequencies &amp; Effective Modal Mass"}</h2>
  <table>
    ${modalResult.buckling?"<tr><th>Mode</th><th>Critical pressure (MPa)</th><th>Load factor</th><th>Lobes / eigen residual</th></tr>":"<tr><th>Mode</th><th>Frequency (Hz)</th><th>Angular Freq (rad/s)</th><th>Effective Mass Ratio (X / Y / Z)</th></tr>"}
    ${modalRows}
  </table>` : ""}

  ${thermalResult ? `<h2>5. Steady-State Thermal Analysis</h2>
  <table>
    <tr><th>Min Temp</th><th>Max Temp</th><th>Max Heat Flux</th><th>Heat In / Out</th><th>Energy Balance Error</th></tr>
    <tr class="mono">
      <td>${thermalResult.minTemp.toFixed(2)} °C</td>
      <td>${thermalResult.maxTemp.toFixed(2)} °C</td>
      <td>${thermalResult.maxFluxWm2.toFixed(2)} W/m²</td>
      <td>${thermalResult.totalHeatInW.toFixed(2)} W / ${thermalResult.totalHeatOutW.toFixed(2)} W</td>
      <td>${(thermalResult.energyBalanceRelError * 100).toExponential(2)}%</td>
    </tr>
  </table>` : ""}

  ${linearization ? `<h2>6. Elastic stress linearization (code classification unverified)</h2>
  <table>
    <tr><th>Thickness</th><th>Membrane</th><th>Bending</th><th>M+B @ A / B</th><th>Peak @ A / B</th></tr>
    <tr class="mono">
      <td>${(linearization.thicknessM * 1000).toFixed(2)} mm</td>
      <td>${(linearization.membraneVonMisesPa / 1e6).toFixed(2)} MPa</td>
      <td>${(linearization.bendingVonMisesPa / 1e6).toFixed(2)} MPa</td>
      <td>${(linearization.membranePlusBendingAVonMisesPa / 1e6).toFixed(2)} / ${(linearization.membranePlusBendingBVonMisesPa / 1e6).toFixed(2)} MPa</td>
      <td>${(linearization.peakAVonMisesPa / 1e6).toFixed(2)} / ${(linearization.peakBVonMisesPa / 1e6).toFixed(2)} MPa</td>
    </tr>
  </table>` : ""}

  ${pinnedProbes.length > 0 ? `<h2>7. Pinned Stress Probes</h2>
  <table>
    <tr><th>Label</th><th>Element</th><th>Von Mises</th><th>Displacement</th><th>Safety Factor</th><th>Jacobian</th></tr>
    ${probeRows}
  </table>` : ""}
</body>
</html>`;
}

export async function reportInputWithIdentity(input:EngineeringReportInput):Promise<EngineeringReportInput>{
  const {doc,study,mesh,staticResult,modalResult,thermalResult}=input;
  const freshness=engineeringFreshness(mesh?.engineeringReceipt,await analysisInputSha(doc,study),mesh?await analysisMeshSha(mesh):null,staticResult?.kernelWasmSha256??modalResult?.kernelWasmSha256??thermalResult?.kernelWasmSha256??null);
  return freshness==="stale"?{...input,freshness,mesh:null,staticResult:null,modalResult:null,thermalResult:null,linearization:null,pinnedProbes:[]}: {...input,freshness};
}
export async function downloadEngineeringReportHtml(input: EngineeringReportInput): Promise<void> {
  const html = buildEngineeringReportHtml(await reportInputWithIdentity(input));
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${input.doc.name.replace(/[^A-Za-z0-9_-]+/g, "_")}_report.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
