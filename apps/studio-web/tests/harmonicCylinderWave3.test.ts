import {describe,it,expect} from "vitest";
import {harmonicRadial,projectHarmonicAmplitude} from "@g3d/core-contracts";
import {buildPvSolidNodes,makeDefaultPvSpec} from "../src/ui/pvPipingBuilder";
import {harmonicSetup} from "../src/ui/HarmonicCylinderPanel";
describe("Harmonic cylinder source setup",()=>{
 it("uses native pipe spool mean radius, exact rim BC, and distinct pressure target",()=>{
  const spec={...makeDefaultPvSpec("pipe_spool"),innerDiameterM:.99,wallThicknessM:.01,lengthM:1};
  const geom=buildPvSolidNodes(spec,"c"),node=geom.nodes[0],s=harmonicSetup(node,2,1e6);
  expect(s.harmonicCylinder!.meanRadiusM).toBeCloseTo(.5);
  expect(s.harmonicCylinder!.origin).toEqual([0,-.5,0]);
  expect(s.constraints).toHaveLength(2);expect(s.constraints.every(c=>c.kind==="sliding")).toBe(true);
  expect(s.loads[0].id).toBe("harmonic_cylinder_pressure");
  expect(()=>harmonicSetup(node,0,1e6)).toThrow();
 });
 it("recovers signed radial amplitude, not largest total displacement",()=>{
  const node=buildPvSolidNodes({...makeDefaultPvSpec("pipe_spool"),innerDiameterM:.99,wallThicknessM:.01,lengthM:1},"c").nodes[0];
  const s=harmonicSetup(node,2,1e6).harmonicCylinder!;
  const coords=new Float64Array([0,0,.5,.5,0,0,0,-.5,.5,0,.5,.5]);
  const disp=new Float32Array([0,0,.001,-.001,0,0,0,0,0,0,0,0]);
  expect(harmonicRadial([0,0,.5],s).shape).toBeCloseTo(1);
  expect(harmonicRadial([.5,0,0],s).shape).toBeCloseTo(-1);
  expect(projectHarmonicAmplitude(s,{nodeCoordsF64:coords,physicalGroups:[{name:"face_930003",nodeIndices:new Uint32Array([0,1,2,3])}]},{nodalDisplacementF32:disp})).toBeCloseTo(.001,8);
 });
});
