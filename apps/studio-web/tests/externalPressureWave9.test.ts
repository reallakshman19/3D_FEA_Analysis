import {describe,it,expect} from "vitest";
import {bucklingMethodLabel,type FeaStudySpec,type VolumeMeshPayload,type ModalResultPayload} from "@g3d/core-contracts";
import {buildEngineeringReportHtml} from "../src/ui/engineeringReport";
import {buildDemoPreset} from "../src/ui/demoModels";
import {cylinderBucklingEndLoads} from "../../../packages/solver-fea/src/cylinderBucklingLoads";
const study={bucklingCylinder:{amplitudePa:1e6,meanRadiusM:1,surfaceRadiusM:.95,lengthM:1,axis:[0,1,0],origin:[0,0,0],closedEndThrust:true}} as FeaStudySpec;
const groups=[930001,930002].map((id,i)=>({name:"face_"+id,nodeIndices:new Uint32Array([3*i,3*i+1,3*i+2]),edgeSegments:new Uint32Array([3*i,3*i+1,3*i+1,3*i+2,3*i+2,3*i]),surfaceTris:new Uint32Array([3*i,3*i+1,3*i+2])}));
const nodeCoordsF64=Float64Array.from([0,1].flatMap(y=>[0,1,2].flatMap(a=>[Math.cos(a*2*Math.PI/3),y,Math.sin(a*2*Math.PI/3)])));
const shell={physicalGroups:groups,nodeCoordsF64,shellMeta:{isShellMesh:true}} as unknown as VolumeMeshPayload;
const solid={physicalGroups:groups,nodeCoordsF64} as unknown as VolumeMeshPayload;
describe("Hydrostatic cylinder end thrust",()=>{
 it("applies full pπRm² on each distinct end in opposite directions",()=>{
  for(const mesh of [shell,solid]){
   const [a,b]=cylinderBucklingEndLoads(study,mesh);
   expect(a.force_n[1]).toBeCloseTo(1e6*Math.PI,7);
   expect(b.force_n[1]).toBeCloseTo(-1e6*Math.PI,7);
   expect(a.force_n.map((v,i)=>v+b.force_n[i])).toEqual([0,0,0]);
   expect(a.surface_tris.length).toBe(mesh===shell?0:3);
  }
 });
 it("does not change legacy open-end input and refuses missing/ambiguous rims",()=>{
  expect(cylinderBucklingEndLoads({...study,bucklingCylinder:{...study.bucklingCylinder!,closedEndThrust:undefined}},shell)).toEqual([]);
  expect(()=>cylinderBucklingEndLoads(study,{...shell,physicalGroups:[]})).toThrow("both distinct");
  expect(()=>cylinderBucklingEndLoads(study,{...shell,physicalGroups:[...shell.physicalGroups,shell.physicalGroups[0]]})).toThrow("both distinct");
  for(const mesh of [shell,solid]){
   const overlapping={...mesh,physicalGroups:[mesh.physicalGroups[0],{...mesh.physicalGroups[1],nodeIndices:mesh.physicalGroups[0].nodeIndices}]};
   expect(()=>cylinderBucklingEndLoads(study,overlapping)).toThrow("end groups overlap");
  }
  expect(()=>cylinderBucklingEndLoads(study,{...shell,physicalGroups:shell.physicalGroups.map(g=>({...g,edgeSegments:undefined}))})).toThrow("rim edges");
 });
});
describe("Buckling result authority",()=>{
 it("labels legacy and explicit fixed/follower receipts without inferring missing thrust",()=>{
  expect(bucklingMethodLabel({})).toContain("fixed-direction geometric stiffness");
  expect(bucklingMethodLabel({})).toContain("legacy end thrust not recorded");
  expect(bucklingMethodLabel({pressureDirection:"fixed",closedEndThrustN:0})).toContain("open ends, no axial thrust");
  expect(bucklingMethodLabel({pressureDirection:"follower",closedEndThrustN:Math.PI*1e6})).toContain("3141.593 kN per end");
 });
 it("uses the solved result, never a later edited study, in engineering report method and thrust",()=>{
  const demo=buildDemoPreset("cantilever_beam");
  const receipt:ModalResultPayload={dofCount:3,equationDofCount:6,formulation:"shell_cst_dkt",totalMassKg:0,iterations:3,converged:true,
   modes:[{modeIndex:1,frequencyHz:0,omegaRadS:0,participationFactors:[0,0,0],effectiveMassKg:[0,0,0],effectiveMassRatio:[0,0,0]}],modeShapesF32:new Float32Array(3),
   buckling:{factors:[2],pressuresMpa:[2],lobes:[8],residuals:[1e-7],referencePressureMpa:1,pressureDirection:"follower",closedEndThrustN:Math.PI*1e6}};
  const edited={...demo.study,bucklingCylinder:{...study.bucklingCylinder!,pressureDirection:"fixed" as const,closedEndThrust:false}};
  const html=buildEngineeringReportHtml({doc:demo.document,study:edited,mesh:null,staticResult:null,modalResult:receipt,thermalResult:null,linearization:null,pinnedProbes:[]});
  expect(html).toContain("Linear buckling, follower pressure (symmetric load tangent)");
  expect(html).toContain("3141.593 kN per end");
  expect(html).not.toContain("Linear buckling, fixed-direction");
 });
});
