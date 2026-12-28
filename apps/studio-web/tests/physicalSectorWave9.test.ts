import {describe,it,expect} from "vitest";
import {createDefaultDocument,physicalSectorGeometry,sectorMirrorSupports,setupSkirtBenchmark,validatePhysicalSectorStudy,type FeaStudySpec} from "@g3d/core-contracts";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {MATERIAL_PRESETS} from "../src/ui/materialLibrary";
describe("physical axisymmetric solid source sector",()=>{
 it("makes explicit opt-in clipped meridian and leaves legacy full spool unchanged",()=>{
  const spec={...makeDefaultPvSpec("pipe_spool"),innerDiameterM:.2,wallThicknessM:.1,lengthM:1,materialId:"mat_skirt_t3_ref"};
  const full=buildPvSolidNodes(spec,"full").nodes[0],sector=buildPvSolidNodes({...spec,sectorAngleDeg:5},"s").nodes[0];
  expect(full.metadata?.pvSectorAngleDeg).toBeUndefined();expect(physicalSectorGeometry(full)).toBeUndefined();
  expect(sector).toMatchObject({type:"primitive",op:{kind:"revolve",angleDeg:360,physicalSectorDeg:5},metadata:{pvSectorAngleDeg:5}});
  const g=physicalSectorGeometry(sector)!;expect(g.expectedVolumeM3).toBeCloseTo(Math.PI*(.2**2-.1**2)*5/360,12);
  const supports=sectorMirrorSupports(sector);expect(supports.map(c=>c.targets[0].entityId)).toEqual([981001,981002]);
  expect(supports.every(c=>c.kind==="sliding")).toBe(true);
  expect(()=>buildPvSolidNodes({...spec,sectorAngleDeg:60})).toThrow("2–30 degrees");
 });
 it("requires actual sector supports and never imposes radial growth restraint in T3",()=>{
  const spec={...makeDefaultPvSpec("pipe_spool"),innerDiameterM:.2,wallThicknessM:.1,lengthM:1,materialId:"mat_skirt_t3_ref",sectorAngleDeg:5};
  const node=buildPvSolidNodes(spec,"s").nodes[0],doc=createDefaultDocument(),mat=MATERIAL_PRESETS.find(m=>m.id===spec.materialId)!;doc.nodes[node.id]=node;doc.materials[mat.id]=mat;
  const study:FeaStudySpec={id:"s",name:"s",targetNodeIds:[node.id],analysisType:"linear_static",meshSettings:{preset:"custom",elementOrder:2,curvatureRefinement:true,formulation:"tet10"},constraints:[],loads:[]};
  expect(()=>validatePhysicalSectorStudy(node,study)).toThrow("mirror");
  const source=setupSkirtBenchmark(doc,node,study,"T3");validatePhysicalSectorStudy(node,source);
  expect(source.constraints.map(c=>c.id)).toEqual(["skirt_T3_axial","sector_mirror_a","sector_mirror_b"]);
  expect(source.constraints.every(c=>c.kind==="sliding")).toBe(true);
  expect(()=>validatePhysicalSectorStudy(node,{...source,analysisType:"buckling"})).toThrow("unrestricted cylinder");
  expect(()=>validatePhysicalSectorStudy(node,{...source,meshSettings:{...source.meshSettings,formulation:"shell_5dof"}})).toThrow("physical 3D Solid Tet10");
 });
});