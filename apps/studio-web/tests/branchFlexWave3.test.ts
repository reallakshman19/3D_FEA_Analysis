import {it,expect,describe} from "vitest";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {branchSetup} from "../src/ui/BranchFlexPanel";
import {measureBranchFlex} from "@g3d/core-contracts";
const node=buildPvSolidNodes({...makeDefaultPvSpec("nozzle_on_shell"),innerDiameterM:.254-2*.007366,wallThicknessM:.007366,lengthM:.9906,attachmentStationM:.4953,nozzleOdM:.132588,nozzleWallM:.006985,nozzleHeightM:.3683,corrosionAllowanceM:0},"branch").nodes.find(n=>n.id==="branch")!;
describe("EPRI branch source setup and rigid-cap flexibility",()=>{
 it("creates one clamp, two independent rigid rings, and pure signed unit moment",()=>{
  const a=branchSetup(node,"inPlane",1000,200e9,.28);expect(a.constraints.map(c=>c.kind)).toEqual(["fixed","rigid_ring","rigid_ring"]);expect(a.loads[0].kind==="wrench"&&a.loads[0].momentNm).toEqual([0,0,1000]);
 });
 it("fits exact small rigid rotation and subtracts the source beam rotation",()=>{
  const s=branchSetup(node,"outOfPlane",1000,200e9,.28).branchFlex!;
  const coords=new Float64Array([0,0,1,0,1,0,0,0,-1,0,-1,0]),u=new Float32Array([0,-.012,0,0,0,.012,0,.012,0,0,0,-.012]);
  const out=measureBranchFlex(s,{nodeCoordsF64:coords,physicalGroups:[{name:"face_900003",nodeIndices:new Uint32Array([0,1,2,3])}]},{nodalDisplacementF32:u});
  expect(out.rotationRad).toBeCloseTo(.012,8);expect(out.rigidFitResidualM).toBeLessThan(1e-9);expect(out.flexibilityK).toBeGreaterThan(0);
 });
});

import {branchMidsurfacePoint} from "../../../packages/mesher-gmsh/src/branchMidsurface";
it("projects shared saddle intersection onto both exact midsurface cylinders",()=>{
 const p={origin:[0,0,0] as [number,number,number],hostAxis:[1,0,0] as [number,number,number],attachmentAxis:[0,1,0] as [number,number,number],stationM:.5,hostOuterRadiusM:.127,hostThicknessM:.005,attachmentOuterRadiusM:.055,attachmentThicknessM:.003};
 const x=.5+.055*Math.cos(.8),z=.055*Math.sin(.8),y=Math.sqrt(.127**2-z*z),q=branchMidsurfacePoint(p,[x,y,z]);
 expect(Math.hypot(q[1],q[2])).toBeCloseTo(.1245,12);expect(Math.hypot(q[0]-.5,q[2])).toBeCloseTo(.0535,12);
});
