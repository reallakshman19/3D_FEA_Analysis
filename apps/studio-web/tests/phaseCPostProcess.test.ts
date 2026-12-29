import {analysisInputSha,analysisMeshSha,applyDeltaOp} from "@g3d/core-contracts";
import {MATERIAL_PRESETS,nominalYieldPa,studyTargetMaterial} from "../src/ui/materialLibrary";
import type { FeaResultPayload, StressLinearizationPayload, VolumeMeshPayload } from "@g3d/core-contracts";
import { describe, expect, it } from "vitest";
import { buildDemoPreset } from "../src/ui/demoModels";
import { buildEngineeringReportHtml,reportInputWithIdentity } from "../src/ui/engineeringReport";
import { computeMeshBounds, extractActiveScalarArray, assignStudyMaterialCommand } from "../src/ui/studioHelpers";
import { resolveSlicePlaneEquation } from "../src/ui/VolumetricSlicePanel";

describe("Phase C Interactive CAE Post-Processing & Engineering Report", () => {
  const mesh: VolumeMeshPayload = {
    nodeCoordsF64: new Float64Array([0, 0, 0, 2, 0, 0, 0, 1, 0, 0, 0, 0.5]),
    elementConn: new Int32Array([0, 1, 2, 3]),
    elementType: "tet4",
    boundaryTriIndices: new Uint32Array([0, 1, 2]),
    boundaryTriToElement: new Uint32Array([0]),
    elementQuality: new Float32Array([0.87]),
    physicalGroups: [],
    qualityStats: { elementCount: 1, nodeCount: 4, minScaledJacobian: 0.87, maxAspectRatio: 1.3, invertedElementCount: 0 },
  };

  const result: FeaResultPayload = {
    studyId: "s_phasec",
    solverUsed: "rust_faer_cholesky",
    dofCount: 12,
    solveTimeMs: 4.2,
    nodalDisplacementF32: new Float32Array([0, 0, 0, 0.003, 0.004, 0, 0, 0, 0, 0, 0, 0]),
    nodalVonMisesPaF32: new Float32Array([10e6, 150e6, 40e6, 20e6]),
    nodalSafetyFactorF32: new Float32Array([25, 1.67, 6.25, 12.5]),
    nodalPrincipalsPaF32: new Float32Array([12e6, 0, 0, 160e6, 0, 0, 45e6, 0, 0, 22e6, 0, 0]),
    maxDisplacementM: 0.005,
    maxVonMisesPa: 150e6,
    maxPrincipalPa: 160e6,
    minSafetyFactor: 1.67,
    reactionForceN: [0, 10000, 0],
    equilibriumAudit: {
      totalAppliedForceN: [0, -10000, 0],
      totalReactionForceN: [0, 10000, 0],
      forceBalanceRelError: 1e-12,
      totalAppliedMomentNm: [0, 0, -10000],
      totalReactionMomentNm: [0, 0, 10000],
      momentBalanceRelError: 2e-12,
      maxStressDiscontinuityPa: 5e6,
      meanStressDiscontinuityRatio: 0.03,
    },
    warnings: [],
  };

  it("computes exact mesh bounds and volumetric slice plane equations", () => {
    const b = computeMeshBounds(mesh);
    expect(b.min).toEqual([0, 0, 0]);
    expect(b.max).toEqual([2, 1, 0.5]);

    const eqY = resolveSlicePlaneEquation(mesh, { enabled: true, axis: "y", flipped: false, fraction: 0.5 });
    expect(eqY.normal).toEqual([0, 1, 0]);
    expect(eqY.offset).toBeCloseTo(0.5, 6);

    const eqFlip = resolveSlicePlaneEquation(mesh, { enabled: true, axis: "x", flipped: true, fraction: 0.25 });
    expect(eqFlip.normal).toEqual([-1, 0, 0]);
    expect(eqFlip.offset).toBeCloseTo(-0.5, 6);
  });

  it("extracts active scalar arrays for displacement and max_principal fields", () => {
    const disp = extractActiveScalarArray(mesh, result, "displacement");
    expect(disp[1]).toBeCloseTo(0.005, 6);
    const s1 = extractActiveScalarArray(mesh, result, "max_principal");
    expect(s1[1]).toBeCloseTo(160e6, -1);
  });

  it("generates a complete HTML/Print engineering calculation report with equilibrium and unclassified elastic SCL sections", () => {
    const demo = buildDemoPreset("cantilever_beam");
    const lin: StressLinearizationPayload = {
      pointA: [0.5, 0, 0], pointB: [0.5, 0.1, 0], thicknessM: 0.1, samples: [],
      membraneTensorPa: [40e6, 0, 0, 0, 0, 0], bendingTensorPa: [120e6, 0, 0, 0, 0, 0],
      membraneVonMisesPa: 40e6, membraneTrescaPa: 40e6, bendingVonMisesPa: 120e6,
      membranePlusBendingAVonMisesPa: 80e6, membranePlusBendingBVonMisesPa: 160e6,
      peakAVonMisesPa: 0, peakBVonMisesPa: 0,
    };

    const html = buildEngineeringReportHtml({
      doc: demo.document,
      study: demo.study,
      mesh,
      staticResult: result,
      modalResult: null,
      thermalResult: null,
      linearization: lin,
      pinnedProbes: [],
    });

    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Cantilever Beam Benchmark");
    expect(html).toContain("150.000 MPa");
    expect(html).toContain("Elastic stress linearization (code classification unverified)");
    expect(html).toContain("40.00 MPa");
    expect(html).toContain("120.00 MPa");
  });
  it("binds the report to the first solver target, not the first unrelated material",async()=>{
    const d=buildDemoPreset("cantilever_beam"),doc=d.document,study=d.study;
    const steel=MATERIAL_PRESETS.find(m=>m.id==="mat_steel_a36")!,al=MATERIAL_PRESETS.find(m=>m.id==="mat_al_6061_t6")!;
    doc.materials={[al.id]:al,[steel.id]:steel};
    const id=study.targetNodeIds[0],node=doc.nodes[id];
    if(!("materialId" in node))throw Error("Expected solid");
    node.materialId=steel.id;
    const input={doc,study,mesh:{...mesh},staticResult:{...result,kernelWasmSha256:"a".repeat(64)},modalResult:null,thermalResult:null,linearization:null,pinnedProbes:[]};
    input.mesh.engineeringReceipt={schema:"g3d-engineering-receipt/1",inputSha256:await analysisInputSha(doc,study),meshSha256:await analysisMeshSha(mesh),wasmSha256:"a".repeat(64),analysisType:study.analysisType,targetNodeIds:study.targetNodeIds,formulation:"tet4"};
    const checked=await reportInputWithIdentity(input),html=buildEngineeringReportHtml(checked);
    expect(checked.freshness).toBe("verified");expect(html).toContain("A36 Mild Steel");expect(html).toContain("200.00 GPa");expect(html).not.toContain("6061-T6 Aluminum");expect(html).toContain("DEVELOPMENT PREVIEW ONLY");
    expect(studyTargetMaterial(doc,{...study,targetNodeIds:[]})?.id).toBe(steel.id);
    node.materialId=al.id;
    const stale=await reportInputWithIdentity(input);expect(stale.freshness).toBe("stale");expect(stale.staticResult).toBeNull();
    expect(buildEngineeringReportHtml(stale)).not.toContain("150.000 MPa");
  });
  it("assigns material to the same fallback body as the blank-study solver before face binding",()=>{
    const d=buildDemoPreset("cantilever_beam"),doc=d.document,study={...d.study,targetNodeIds:[]};
    const id=doc.rootNodeIds.at(-1)!,steel=MATERIAL_PRESETS.find(m=>m.id==="mat_steel_a36")!,al=MATERIAL_PRESETS.find(m=>m.id==="mat_al_6061_t6")!;
    const node=doc.nodes[id];if(!("materialId" in node))throw Error("Expected solid");
    doc.materials={[al.id]:al};node.materialId=al.id;
    const cmd=assignStudyMaterialCommand(doc,study,steel);
    const assigned=cmd.forwardOps.reduce((cur,op)=>applyDeltaOp(cur,op),doc);
    expect(studyTargetMaterial(assigned,study)?.id).toBe(steel.id);
    const undone=cmd.inverseOps.reduce((cur,op)=>applyDeltaOp(cur,op),assigned);
    expect(studyTargetMaterial(undone,study)?.id).toBe(al.id);
  });
  it("holds all six elastic-only reference strengths while retaining nominal values",()=>{
    const refs=MATERIAL_PRESETS.filter(m=>m.id.endsWith("_ref"));
    expect(refs).toHaveLength(6);for(const m of refs)expect(nominalYieldPa(m)).toBeNull();
    expect(nominalYieldPa(MATERIAL_PRESETS.find(m=>m.id==="mat_steel_a36"))).toBe(250e6);
    expect(nominalYieldPa(undefined)).toBeNull();
  });
});
