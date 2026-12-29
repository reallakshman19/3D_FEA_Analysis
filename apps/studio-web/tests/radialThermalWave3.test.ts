import {it,expect,describe} from "vitest";
import {radialThermalReference} from "@g3d/core-contracts";
import {makeDefaultPvSpec,buildPvSolidNodes} from "../src/ui/pvPipingBuilder";
import {radialThermalSetup} from "../src/ui/RadialThermalPanel";
describe("T1 source unit reconciliation",()=>{
 it("distinguishes source k=1 W/mmK from SI k=1 W/mK",()=>{
  const n=buildPvSolidNodes({...makeDefaultPvSpec("pipe_spool"),innerDiameterM:.2,wallThicknessM:.1,lengthM:.05},"r").nodes[0];
  const a=radialThermalSetup(n,100,0,1,32),b=radialThermalSetup(n,100,0,1000,32),ra=radialThermalReference(a.radialThermal!),rb=radialThermalReference(b.radialThermal!);
  expect(ra.referenceMidC).toBeCloseTo(41.503749927884385,9);expect(ra.referenceHeatW).toBeCloseTo(45.32360141827194,9);expect(rb.referenceHeatW).toBeCloseTo(45323.60141827194,7);
  expect(a.thermalSettings?.boundaries.map(x=>x.targets[0].entityId)).toEqual([940001,940002]);
 });
});
