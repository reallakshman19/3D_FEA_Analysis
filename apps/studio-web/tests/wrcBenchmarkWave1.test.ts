import {describe,it,expect} from "vitest";
import {createDefaultDocument} from "@g3d/core-contracts";
import {buildPvSolidNodes,makeDefaultPvSpec,buildPvScenarioPreset} from "../src/ui/pvPipingBuilder";
import {evaluateWrcRoundAttachment} from "../../../packages/solver-fea/src/wrc537Cylindrical";
import {wrcFrame,globalToWrc,wrcToGlobal} from "../src/ui/wrcGlobalAxes";
import {nozzleGeometryError} from "../src/ui/pvNozzleGeometry";
import {withActiveStudy,readBenchmarkProject} from "../src/ui/benchmarkProjectIo";
describe("Wave 1 WRC source-qualified inputs",()=>{
 it("maps the source CAESAR vertical vessel forces and moments, preserving units",()=>{
  const frame=wrcFrame("+Y","+X",0), w=globalToWrc([-161,-2109,53],[775,-121,-33],frame);
  expect(w).toEqual({P:-161,Vc:-53,Vl:-2109,Mc:121,Ml:33,Mt:-775});
  expect(wrcToGlobal(w,frame)).toEqual({F:[-161,-2109,53],M:[775,-121,-33]});
  expect(()=>globalToWrc([NaN,0,0],[0,0,0],frame)).toThrow(/explicitly/);
 });
 it("reproduces PAD36 two analytical locations with separate pressure and typed SCF",()=>{
  const list=evaluateWrcRoundAttachment({shellOdM:2.161,shellThicknessM:.025,corrosionAllowanceM:0,attachmentOdM:.9144,padOdM:1.0644,padThicknessM:.025,designPressurePa:523700,Kn:1.2,Kb:1.2,loads:{P:-25926.99,Vc:22115.01,Vl:69592.96,Mc:-45209.96,Ml:78037.98,Mt:101000.95}});
  expect(list.map(x=>x.locationId)).toEqual(["JUNCTION","PAD_EDGE"]);
  expect(list[1].result.governingLocation).toBe("Cu");
  expect(list[1].result.governingSiMpa).toBeCloseTo(108.779556868,6);
 });
 it("constructs hollow dummy trunnion before union; no carrier penetration",()=>{
  const spec={...makeDefaultPvSpec("nozzle_on_shell"),innerDiameterM:.5846,wallThicknessM:.0127,lengthM:2.3892,attachmentStationM:1.1946,attachmentKind:"trunnion" as const,trunnionConstruction:"HOLLOW" as const,nozzleOdM:.2731};
  expect(nozzleGeometryError(spec)).toBeNull();
  const built=buildPvSolidNodes(spec,"t");
  const tube=built.nodes.find(n=>n.id==="t_tr_tube")!;
  expect(tube.type==="boolean"&&tube.operandIds).toEqual(["t_att","t_tr_bore"]);
  const root=built.nodes.find(n=>n.id==="t")!;
  expect(root.type==="boolean"&&root.operandIds).toEqual(["t_u_out","t_h_bore"]);
  expect(buildPvSolidNodes({...spec,trunnionConstruction:"SOLID"},"s").nodes.some(n=>n.id.includes("tr_bore"))).toBe(false);
 });
 it("uses curved concentric repad exterior and refuses out-of-range CAD geometry",()=>{
  const spec={...makeDefaultPvSpec("nozzle_on_shell"),innerDiameterM:2.111,wallThicknessM:.025,lengthM:8.544,attachmentStationM:4.272,nozzleOdM:.9144,padOdM:1.0644,repadThicknessM:.025};
  const built=buildPvSolidNodes(spec,"p"),pad=built.nodes.find(n=>n.id==="p_repad")!;
  expect(pad.type==="boolean"&&pad.booleanOp).toBe("intersect");
  const out=built.nodes.find(n=>n.id==="p_pad_outer")!;
  expect(out.type==="primitive"&&out.op.kind==="cylinder"&&out.op.radiusTop).toBeCloseTo(1.1055,9);
  expect(nozzleGeometryError({...spec,lengthM:.1})).not.toBeNull();
 });
 it("saves and reopens the actual geometry, constraints, material and study without cached results",()=>{
  const ex=buildPvScenarioPreset("pv_wrc537_ex1");
  const doc=withActiveStudy(ex.document,{...ex.study,cachedResultAssetHash:"old-result"});
  const opened=readBenchmarkProject(JSON.stringify(doc));
  expect(opened.study.constraints).toEqual(ex.study.constraints);
  expect(opened.study.loads).toEqual(ex.study.loads);
  expect(opened.study.cachedResultAssetHash).toBeUndefined();
  expect(()=>readBenchmarkProject(JSON.stringify(createDefaultDocument()))).toThrow(/single/);
  const implicit={...ex.study,targetNodeIds:[],cachedMeshAssetHash:"old-mesh"};
  const saved=withActiveStudy(ex.document,implicit);
  expect(saved.studies![implicit.id].targetNodeIds).toEqual(ex.document.rootNodeIds.slice(-1));
  expect(saved.studies![implicit.id].cachedMeshAssetHash).toBeUndefined();
  const legacy=readBenchmarkProject(JSON.stringify({...ex.document,studies:{[implicit.id]:implicit}}));
  expect(legacy.study.targetNodeIds).toEqual(ex.document.rootNodeIds.slice(-1));
  expect(legacy.study.constraints).toEqual(ex.study.constraints);
  expect(legacy.study.loads).toEqual(ex.study.loads);
  expect(()=>readBenchmarkProject(JSON.stringify({...ex.document,studies:{[implicit.id]:{...implicit,targetNodeIds:["missing"]}}}))).toThrow(/invalid/);
  const blank=createDefaultDocument();
  const blankStudy={...implicit,constraints:[],loads:[]};
  expect(readBenchmarkProject(JSON.stringify(withActiveStudy(blank,blankStudy))).study.targetNodeIds).toEqual([]);
  const buckling={...ex.study,analysisType:"buckling" as const};
  expect(readBenchmarkProject(JSON.stringify(withActiveStudy(ex.document,buckling))).study.analysisType).toBe("buckling");
 });
});

import {parseWettedCylinder,exteriorRadii,sourceCylinderDeviation} from "../../../packages/mesher-gmsh/src/wettedCylinder";
import {estimateStudyMemory,BROWSER_PEAK_RAM_BUDGET_BYTES} from "../../../packages/solver-fea/src/memoryEstimator";
import type {VolumeMeshPayload} from "@g3d/core-contracts";
describe("Wave 1 observed PAD36 falsifiers",()=>{
 it("distinguishes true nozzle cylinder from neighboring host and pad surfaces",()=>{
  const c=parseWettedCylinder(["face_900005","cylinder:0.4472,0.4522","axis:0,1,0","origin:4.272,0,0"])!;
  expect(exteriorRadii(c)[0]).toBeCloseTo(.4572,12);
  expect(sourceCylinderDeviation([[4.7292,1.17,0],[4.272,1.18,.4572],[3.8148,1.19,0]],c,.4572)).toBeLessThan(1e-12);
  expect(sourceCylinderDeviation([[4.7292,1.17,0],[4.272,1.08,0],[3.8148,1.19,0]],c,.4572)).toBeGreaterThan(.4);
  expect(()=>parseWettedCylinder(["cylinder:1,0.9","axis:0,1,0","origin:0,0,0"])).toThrow(/Invalid/);
 });
 it("rejects the observed PAD36 619k-DOF Tet10 assembly before a WASM allocation trap",()=>{
  const mesh={nodeCoordsF64:new Float64Array(206380*3),qualityStats:{elementCount:110738},elementType:"tet10"} as VolumeMeshPayload;
  expect(estimateStudyMemory(mesh).estimatedPeakBytes).toBeGreaterThan(BROWSER_PEAK_RAM_BUDGET_BYTES);
  const smaller={...mesh,nodeCoordsF64:new Float64Array(70837*3),qualityStats:{elementCount:40000}} as VolumeMeshPayload;
  expect(estimateStudyMemory(smaller).estimatedPeakBytes).toBeLessThan(BROWSER_PEAK_RAM_BUDGET_BYTES);
 });
});

import {inspectShellTopology} from "../../../packages/mesher-gmsh/src/shellTopology";
import {padBoreFace,padBoreThickness} from "../../../packages/mesher-gmsh/src/padShellSurface";
describe("PAD36 disconnected exterior skin falsifier",()=>{
 it("detects disconnected and degenerate triangles rather than reporting fabricated quality",()=>{
  const p=new Float64Array([0,0,0,1,0,0,0,1,0,2,0,0,3,0,0,2,1,0]);
  expect(inspectShellTopology(p,new Uint32Array([0,1,2,3,4,5])).componentSizes).toEqual([3,3]);
  expect(inspectShellTopology(p,new Uint32Array([0,1,1])).degenerate).toBe(1);
 });
 it("retains only exact bore-side host/neck skin and assigns explicit pad thickness",()=>{
  const p:import("@g3d/core-contracts").CylindricalNozzleMeshProfile={origin:[0,0,0],hostAxis:[1,0,0],attachmentAxis:[0,1,0],stationM:4.272,hostOuterRadiusM:1.0805,hostThicknessM:.025,attachmentOuterRadiusM:.4572,attachmentThicknessM:.01,padThicknessM:.025,padFootprintRadiusM:.5322};
  expect(padBoreFace(p,[[4.272,1.0555,0],[4.772,1.0555,0],[4.272,0,1.0555]])).toBe("host");
  expect(padBoreFace(p,[[4.7192,1.17,0],[4.272,1.18,.4472],[3.8248,1.19,0]])).toBe("neck");
  expect(padBoreThickness(p,"host",[4.75,1.0555,0])).toBeCloseTo(.05);
  expect(padBoreThickness(p,"host",[4.85,1.0555,0])).toBeCloseTo(.025);
 });
});

import {nozzleMeshProfile} from "../src/app/nozzleMeshProfile";
import {inRigidFootprint,footprintCentroid} from "../../../packages/mesher-gmsh/src/rigidFootprint";
import {buildRustGeneralShellConfig} from "@g3d/solver-fea";
import {buildWrcBenchmarkFaceActions} from "../src/ui/pvWrcFaceActions";
import {parseFaceHint} from "@g3d/mesher-gmsh";
describe("Explicit equivalent stiff-footprint shell",()=>{
 it("requires opt-in for a solid lug and uses source LAFEA rectangle not an invented thin attachment",()=>{
  const spec={...makeDefaultPvSpec("nozzle_on_shell"),attachmentKind:"lug" as const,lugLengthAlongM:.2,lugWidthAroundM:.1};
  const built=buildPvSolidNodes(spec,"lug"),node=built.nodes.find(n=>n.id==="lug")!;
  expect(nozzleMeshProfile(node)).toBeUndefined();
  const p=nozzleMeshProfile(node,true)!;
  expect(p.rigidFootprint?.plugFactor).toBe(4);
  expect(inRigidFootprint(p,[p.stationM,.494,0])).toBe(true);
  expect(inRigidFootprint(p,[p.stationM+.11,.494,0])).toBe(false);
  expect(inRigidFootprint(p,[p.stationM,-.494,0])).toBe(false);
  const physical=nozzleMeshProfile(node,false,true)!;expect(physical.rigidFootprint).toBeUndefined();
 });
 it("preserves the signed resultant at the actual tip reference when applying the equivalent footprint wrench",()=>{
  const ex=buildPvScenarioPreset("pv_wrc537_ex1"),nodeId=ex.study.targetNodeIds[0];
  const spec={...makeDefaultPvSpec("nozzle_on_shell"),attachmentKind:"lug" as const};
  const actions=buildWrcBenchmarkFaceActions(nodeId,spec,{P:-1000,Vc:200,Vl:-300,Mc:400,Ml:-500,Mt:0});
  const load=actions.loads[0];if(load.kind!=="wrench")throw Error("expected wrench");
  const tip=parseFaceHint("face_900003|"+load.targets[0].signature).attachmentTip!;
  const xyz=new Float64Array([1.4,.494,-.03,1.6,.494,-.03,1.5,.494,.06]),tris=[0,1,2],g=footprintCentroid(xyz,tris);
  const mesh={nodeCoordsF64:xyz,physicalGroups:[{tag:100,name:"face_900003",dim:2,nodeIndices:Uint32Array.from(tris),surfaceTris:Uint32Array.from(tris),nodesPerSurfaceTri:3,qualifiedFootprint:{...g,tipCenter:tip,plugFactor:4}}],shellMeta:{isShellMesh:true,defaultThicknessM:.012}} as VolumeMeshPayload;
  const cfg=buildRustGeneralShellConfig(ex.document,{...ex.study,constraints:[],loads:[load]},mesh);
  const w=cfg.loads[0] as {force_n:number[];moment_nm:number[]};
  expect(w.force_n).toEqual(load.forceN);
  const d=tip[1]-g.centroid[1];
  expect(w.moment_nm[0]).toBeCloseTo(load.momentNm[0]+d*load.forceN[2],9);
  expect(w.moment_nm[2]).toBeCloseTo(load.momentNm[2]-d*load.forceN[0],9);
 });
});
