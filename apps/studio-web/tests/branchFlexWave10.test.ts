import {describe,it,expect} from "vitest";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {branchSetup} from "../src/ui/BranchFlexPanel";
import {measureBranchFlex,type BranchMode} from "@g3d/core-contracts";
const node=buildPvSolidNodes({...makeDefaultPvSpec("nozzle_on_shell"),innerDiameterM:.254-2*.00508,wallThicknessM:.00508,lengthM:.9906,attachmentStationM:.4953,nozzleOdM:.032766,nozzleWallM:.0016256,thinWallBranch:true,nozzleHeightM:.3683,corrosionAllowanceM:0},"branch").nodes.find(n=>n.id==="branch")!;
const E=200e9,M=1000,nu=.28;
function fit(mode:BranchMode,ends:"one"|"both"){
 const s=branchSetup(node,mode,M,E,nu,ends).branchFlex!;
 const axis=s.rotationAxis,pts=[[1,0,0],[0,1,0],[0,0,1],[-1,0,0],[0,-1,0],[0,0,-1]],theta=.01;
 const u=pts.flatMap(([x,y,z])=>[theta*(axis[1]*z-axis[2]*y),theta*(axis[2]*x-axis[0]*z),theta*(axis[0]*y-axis[1]*x)]);
 return {s,meas:measureBranchFlex(s,{nodeCoordsF64:new Float64Array(pts.flat()),physicalGroups:[{name:"face_900003",nodeIndices:new Uint32Array([0,1,2,3,4,5])}]},{nodalDisplacementF32:new Float32Array(u)})};
}
describe("EPRI LC1–3/LC7–9 source fixtures",()=>{
 it("builds exact source fixture and action receipt; old one-end default unchanged",()=>{
  const old=branchSetup(node,"inPlane",M,E,nu),both=branchSetup(node,"inPlane",M,E,nu,"both");
  expect(old.constraints.map(c=>[c.kind,c.targets[0].entityId])).toEqual([["fixed",900001],["rigid_ring",900002],["rigid_ring",900003]]);
  expect(both.constraints.map(c=>[c.kind,c.targets[0].entityId])).toEqual([["fixed",900001],["fixed",900002],["rigid_ring",900003]]);
  expect(both.loads).toEqual(old.loads);expect(both.branchFlex?.runEnds).toBe("both");
  expect(both.branchFlex?.actionKey).toBe(JSON.stringify([both.constraints,both.loads]));
  expect(both.branchFlex?.actionKey).not.toBe(JSON.stringify([old.constraints,both.loads]));
 });
 for(const mode of ["inPlane","outOfPlane","torsion"] as const)it(`independent EPRI beam subtraction ${mode} both vs historic one`,()=>{
  const a=fit(mode,"one"),b=fit(mode,"both"),s=a.s;
  const Ip=Math.PI/64*(s.runOdM**4-(s.runOdM-2*s.runWallM)**4),Ib=Math.PI/64*(s.branchOdM**4-(s.branchOdM-2*s.branchWallM)**4);
  const branch=M*s.projectionM*(mode==="torsion"?1.3:1)/(E*Ib);
  const one=M*s.runLengthM*(mode==="outOfPlane"?1.3:1)/(2*E*Ip),both=M*s.runLengthM*(mode==="outOfPlane"?1.3/4:1/16)/(E*Ip);
  expect(a.meas.beamRotationRad).toBeCloseTo(branch+one,13);expect(b.meas.beamRotationRad).toBeCloseTo(branch+both,13);
  expect(a.meas.rotationRad).toBeCloseTo(.01,8);expect(b.meas.rotationRad).toBeCloseTo(.01,8);
  expect(b.meas.flexibilityK-a.meas.flexibilityK).toBeCloseTo((one-both)*E*Ib/(M*s.branchOdM),9);
 });
});
import {nozzleGeometryError} from "../src/ui/pvNozzleGeometry";
import {readPvSpecFromNode} from "../src/ui/pvPipingBuilder";
import {nozzleMeshProfile} from "../src/app/nozzleMeshProfile";
it("retains sub-2mm actual CAD and mesh wall only on explicitly selected thin open branch",()=>{
 const spec={...makeDefaultPvSpec("nozzle_on_shell"),innerDiameterM:.254-2*.00254,wallThicknessM:.00254,lengthM:.9906,attachmentStationM:.4953,nozzleOdM:.0635,nozzleWallM:.000635,nozzleHeightM:.3683,corrosionAllowanceM:0,designPressurePa:0};
 expect(nozzleGeometryError(spec)).toContain("2 mm");
 const exact={...spec,thinWallBranch:true};expect(nozzleGeometryError(exact)).toBeNull();
 const built=buildPvSolidNodes(exact,"thin"),root=built.nodes.find(n=>n.id===built.rootNodeId)!,bore=built.nodes.find(n=>n.id==="thin_n_bore")!;
 expect(bore.type).toBe("primitive");if(bore.type!=="primitive"||bore.op.kind!=="cylinder")throw Error("No physical exact bore");
 expect(bore.op.radiusTop).toBeCloseTo(.0635/2-.000635,12);
 expect(readPvSpecFromNode(root)?.nozzleWallM).toBe(.000635);expect(readPvSpecFromNode(root)?.thinWallBranch).toBe(true);
 expect(nozzleMeshProfile(root)?.attachmentThicknessM).toBe(.000635);
 expect(nozzleGeometryError({...exact,designPressurePa:1e6})).toContain("unpressurized");
 expect(nozzleGeometryError({...exact,nozzleWallM:.0003})).toContain("0.5 mm");
 expect(nozzleMeshProfile({...root,metadata:{...root.metadata,pvDesignPressurePa:1e6}})).toBeUndefined();
});