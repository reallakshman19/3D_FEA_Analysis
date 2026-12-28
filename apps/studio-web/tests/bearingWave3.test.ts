import {describe,it,expect} from "vitest";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {bearingSetup} from "../src/ui/BearingStudyPanel";
import {bearingShellMesh} from "../../../packages/mesher-gmsh/src/bearingShellMesh";
import {buildBearingConfig} from "../../../packages/solver-fea/src/bearingConfig";
describe("Bearing source and unilateral contact separation",()=>{
 it("keeps two distinct footprint groups and creates compression springs only in contact mode",()=>{
  const node=buildPvSolidNodes({...makeDefaultPvSpec("pipe_spool"),innerDiameterM:.1082,wallThicknessM:.00305,lengthM:.7858},"p").nodes[0];
  const a=bearingSetup(node,"prescribed",.1,.001778,1000,1e10,0),b=bearingSetup(node,"compression",.1,.001778,1000,1e10,0);
  const mesh=bearingShellMesh(a.bearingStudy!,{preset:"custom",elementOrder:1,curvatureRefinement:true,maxElementSizeM:.02,localJunctionElementSizeM:.002});
  expect(mesh.physicalGroups).toHaveLength(4);expect(mesh.qualityStats.invertedElementCount).toBe(0);
  const study={...a,analysisType:"linear_static",id:"a",name:"a",targetNodeIds:["p"],meshSettings:{preset:"standard",elementOrder:2,curvatureRefinement:true}} as const;
  const ca=buildBearingConfig(study as any,mesh),cb=buildBearingConfig({...study,...b} as any,mesh);
  expect(ca.constraints).toHaveLength(3);expect(cb.constraints).toHaveLength(4);expect(Math.abs(ca.loads[0].pressure_pa/(1000/(.1*.001778))-1)).toBeLessThan(.001);
 });
});
