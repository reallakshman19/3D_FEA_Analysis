import {describe,it,expect} from "vitest";
import {trunnionMemberHand,trunnionRoundLines,trunnionWeldLoadRing,calculateTrunnionHand} from "@g3d/core-contracts";
describe("Trunnion empirical source screening",()=>{
 it("uses circular tube and ring section with explicit force lever arm",()=>{
  const D=100,w=5,arm=200,F=1000,r=50,a=4/Math.SQRT2;
  const sec=trunnionMemberHand(D,w,arm,{FA:500,FL:F,FC:0,ML:0,MC:0,MT:0});
  expect(sec.d).toBe(90);expect(sec.I).toBeCloseTo(Math.PI*(100**4-90**4)/64,7);expect(sec.S).toBeCloseTo(F*arm/sec.Z+500/sec.A,9);
  const v=trunnionWeldLoadRing(D,4,arm,{normal:40,shear:30,equivalent:45});
  expect(v.A).toBeCloseTo(2*Math.PI*r*a,7);expect(v.Z).toBeCloseTo(Math.PI*a*r*r,7);expect(v.bending).toBeCloseTo(40*v.Z/arm,8);expect(v.sigmaEq).toBeCloseTo(Math.hypot(v.sigmaB,Math.sqrt(3)*v.tau),10);
  expect(()=>trunnionMemberHand(D,D/2,arm,{FA:0,FL:0,FC:0,ML:0,MC:0,MT:0})).toThrow();
 });
 it("preserves effective wall, pressure wall, torsion warning and separate weld checks",()=>{
  const line=trunnionRoundLines(50,10000,20000,500);expect(line.fL).toBeCloseTo(10000/(Math.PI*2500),12);
  const v=calculateTrunnionHand({pipeOD:200,pipeWall:10,corrosion:1,millTolerancePct:10,trunnionOD:100,trunnionWall:5,arm:100,pad:{extension:40,thickness:6,millTolerancePct:0},loads:{FA:500,FL:1000,FC:0,ML:0,MC:0,MT:10000},pressure:1,pipeAllowable:138,memberAllowable:100,thermal:false,capAllowable:false,weld:{leg:5,limits:{normal:50,shear:30,equivalent:55}}});
  expect(v.wall).toBe(8);expect(v.weldLine.fL).toBeCloseTo(100000/(Math.PI*2500),10);expect(v.padEdge!.fL).toBeCloseTo(100000/(Math.PI*8100),10);expect(v.weld!.shear).toBeGreaterThan(1000/v.weld!.A);expect(v.notes[0]).toMatch(/torsion/);
 });
});
