import {describe,it,expect} from "vitest";
import {createDefaultDocument,setupSkirtBenchmark,validateSkirtBenchmark,skirtImposedTemperature,thickCylinderStress,type FeaStudySpec,type VolumeMeshPayload} from "@g3d/core-contracts";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {MATERIAL_PRESETS} from "../src/ui/materialLibrary";
import {buildRustSolveConfig,buildRustGeneralShellConfig,matchGroups} from "../../../packages/solver-fea/src/rustConfigAdapter";
import {skirtEdgeReference,constitutiveThermalTensor} from "../src/ui/skirtBenchmarkResult";
import {tet10LineSampler} from "../src/ui/skirtTetSampler";
function setup(t3:boolean,formulation:"tet10"|"shell_5dof"){
 const material=MATERIAL_PRESETS.find(m=>m.id===(t3?"mat_skirt_t3_ref":"mat_sa106_b"))!;
 const geom=buildPvSolidNodes({...makeDefaultPvSpec("pipe_spool"),innerDiameterM:t3?.2:1.982,wallThicknessM:t3?.1:.018,lengthM:t3?1:3.25,materialId:material.id},"skirt"),node=geom.nodes[0];
 const doc=createDefaultDocument();doc.materials[material.id]=material;doc.nodes[node.id]=node;
 const study:FeaStudySpec={id:"s",name:"s",targetNodeIds:[node.id],analysisType:"linear_static",meshSettings:{preset:"custom",elementOrder:2,curvatureRefinement:true,formulation},constraints:[],loads:[]};
 return {doc,node,study};
}
describe("Exact source skirt cases",()=>{
 it("derives equal total film for shell and solid, independently for both K",()=>{
  for(const id of ["T2-K1","T2-K2.7"] as const){
   const a=setup(false,"shell_5dof"),b=setup(false,"tet10"),sa=setupSkirtBenchmark(a.doc,a.node,a.study,id),sb=setupSkirtBenchmark(b.doc,b.node,b.study,id);
   const conv=(s:FeaStudySpec)=>s.thermalSettings!.boundaries.reduce((h,b)=>h+(b.kind==="convection"?b.hWm2K:0),0);
   expect(sa.skirtBenchmark!.finM).toBeCloseTo(id==="T2-K1"?1.7304083942378007:4.672102664442062,12);
   expect(conv(sa)).toBeCloseTo(conv(sb),12);expect(sa.thermalSettings!.boundaries).toHaveLength(2);expect(sb.thermalSettings!.boundaries).toHaveLength(3);
   validateSkirtBenchmark(a.doc,sa);expect(()=>validateSkirtBenchmark(a.doc,{...sa,meshSettings:{...sa.meshSettings,formulation:"tet10"}})).toThrow("source contract changed");
  }
 });
 it("refuses thin shell for thick T3 and leaves radial symmetry movement free",()=>{
  const a=setup(true,"shell_5dof"),b=setup(true,"tet10");
  expect(()=>setupSkirtBenchmark(a.doc,a.node,a.study,"T3")).toThrow("Tet10");
  const s=setupSkirtBenchmark(b.doc,b.node,b.study,"T3");validateSkirtBenchmark(b.doc,s);
  expect(s.analysisType).toBe("coupled_thermal_static");expect(s.constraints[0]).toMatchObject({kind:"cylindrical",fixAxial:true,fixTangential:true,fixRadial:false});
  expect(s.thermalSettings?.referenceTempC).toBe(0);expect(thickCylinderStress(.1,.2,.1).hoop).toBeCloseTo(-209.82370727617766,9);
  expect(thickCylinderStress(.1,.2,.2).axial).toBeCloseTo(133.03343558096518,9);
  expect(()=>validateSkirtBenchmark(b.doc,{...s,constraints:[]})).toThrow("source contract changed");
 });
 it("radial-free adapter emits axial and tangent only; legacy still emits native cylindrical support",()=>{
  const b=setup(true,"tet10"),s=setupSkirtBenchmark(b.doc,b.node,b.study,"T3");
  const mesh={elementType:"tet10",nodeCoordsF64:Float64Array.from([.1,-.5,0,0,-.5,.1,-.2,-.5,0]),physicalGroups:[{name:"face_980001",tag:1,nodeIndices:Uint32Array.from([0,1,2])}]} as VolumeMeshPayload;
  const cfg=buildRustSolveConfig(b.doc,s,mesh);
  const c=cfg.constraints as {kind:string;direction:number[];node_indices:number[]}[];
  expect(c.map(v=>v.kind)).toEqual(Array(4).fill("prescribed_displacement"));
  expect(c[0].direction).toEqual([0,1,0]);expect(c[1].direction[0]).toBeCloseTo(0);expect(c[2].direction[2]).toBeCloseTo(0);expect(c[3].direction[0]).toBeCloseTo(0);
  const old={...s.constraints[0],fixRadial:undefined} as FeaStudySpec["constraints"][number];
  expect(buildRustSolveConfig(b.doc,{...s,constraints:[old]},mesh).constraints).toMatchObject([{kind:"cylindrical_support"}]);
 });
 it("qualifies actual physical lateral radii rather than treating cylinders as planes",()=>{
  const b=setup(true,"tet10"),s=setupSkirtBenchmark(b.doc,b.node,b.study,"T3"),target=s.thermalSettings!.boundaries[0].targets[0];
  const mesh={elementType:"tet10",nodeCoordsF64:Float64Array.from([.1,-.5,0,0,0,.1,-.1,.5,0]),physicalGroups:[{name:"face_980002",tag:1,nodeIndices:Uint32Array.from([0,1,2])}]} as VolumeMeshPayload;
  expect(matchGroups([target],mesh)).toHaveLength(1);mesh.nodeCoordsF64[0]=.2;expect(()=>matchGroups([target],mesh)).toThrow("off its declared radius");
 });
 it("T4 uses imposed exponential field and exact single meridional slope, not a full clamp",()=>{
  const b=setup(true,"shell_5dof"),geom=buildPvSolidNodes({...makeDefaultPvSpec("pipe_spool"),innerDiameterM:1.99,wallThicknessM:.01,lengthM:.9,materialId:"mat_skirt_t3_ref"},"t4"),node=geom.nodes[0];
  b.doc.nodes[node.id]=node;const s=setupSkirtBenchmark(b.doc,node,{...b.study,targetNodeIds:[node.id]},"T4-150");
  const mesh={elementType:"tet4",shellMeta:{isShellMesh:true,defaultThicknessM:.01},nodeCoordsF64:Float64Array.from([1,-.45,0,0,-.45,1,-1,-.45,0,1,.45,0]),physicalGroups:[{name:"face_980001",tag:1,nodeIndices:Uint32Array.from([0,1,2])}]} as unknown as VolumeMeshPayload;
  const T=skirtImposedTemperature(s.skirtBenchmark!,mesh);expect(T[0]).toBe(100);expect(T[3]).toBeCloseTo(100*Math.exp(-6),12);
  const cfg=buildRustGeneralShellConfig(b.doc,s,mesh),c=cfg.constraints as {kind:string;direction:number[];value_m:number}[];
  expect(c.filter(v=>v.kind==="shell_rotation_fixed")).toHaveLength(3);expect(c.filter(v=>v.value_m===.0012)).toHaveLength(3);expect(c.find(v=>v.kind==="fixed")).toBeUndefined();expect(()=>buildRustGeneralShellConfig(b.doc,{...s,analysisType:"modal"},mesh)).toThrow("qualified only");
  expect(skirtEdgeReference(.15,.01).bending).toBeCloseTo(145.62813322778874,7);expect(skirtEdgeReference(.5,.01).hoop).toBeCloseTo(4.208945922194512,7);
 });
 it("constitutive stress recovery uses actual 3D strain and thermal expansion",()=>{
  const a=12e-6*100,E=200e9,nu=.3;
  expect(constitutiveThermalTensor([[a,0,0],[0,a,0],[0,0,a]],100,E,nu,12e-6)).toEqual([0,0,0,0,0,0]);
  const s=constitutiveThermalTensor([[.001,0,0],[0,-.0003,0],[0,0,-.0003]],0,E,nu,12e-6);
  expect(s[0]).toBeCloseTo(200e6,5);expect(s[1]).toBeCloseTo(0,5);expect(s[2]).toBeCloseTo(0,5);
 });
 it("recovers a quadratic field in physical Tet10 and refuses out-of-mesh extrapolation",()=>{
  const xyz=[[0,0,0],[1,0,0],[0,1,0],[0,0,1],[.5,0,0],[.5,.5,0],[0,.5,0],[0,0,.5],[0,.5,.5],[.5,0,.5]];
  const mesh={elementType:"tet10",nodeCoordsF64:Float64Array.from(xyz.flat()),elementConn:Int32Array.from({length:10},(_,i)=>i)} as VolumeMeshPayload;
  const field=Float64Array.from(xyz.map(([x,y,z])=>x*x+y*y+z*z));
  const s=tet10LineSampler(mesh,[.1,.1,.1],[.3,.2,.1]);expect(s([.3,.2,.1],field,1)[0]).toBeCloseTo(.14,12);expect(s.gradient([.3,.2,.1],field,1)[0]).toEqual(expect.arrayContaining([expect.closeTo(.6,10),expect.closeTo(.4,10),expect.closeTo(.2,10)]));
  expect(()=>s([.7,.7,.7],field,1)).toThrow("does not cover");
 });
});