import {describe,it,expect} from "vitest";
import {wrcPhysicalStation,wrcSourceStationM} from "@g3d/core-contracts";
describe("W14 separate physical cylindrical station definition",()=>{
 it("makes the noncentral WRC frame reversal explicit",()=>{expect(wrcSourceStationM(.3,.22)).toBeCloseTo(.08,12);expect(wrcSourceStationM(.3,.08)).toBeCloseTo(.22,12);expect(wrcSourceStationM(6,3)).toBe(3);});
 it("does not replace the physical radius with WRC equivalent beta or source global stress peak",()=>{
  const rm=.1,t=.01,along=.025,around=.02,ro=rm+t/2;
  const a=wrcPhysicalStation("Au",.4,rm,t,along,around,true)!;
  const b=wrcPhysicalStation("Bl",1,rm,t,along,around,true)!;
  expect(a.local[0]).toBeCloseTo(-.029,12);expect(b.local[0]).toBeCloseTo(.035,12);expect(a.local[1]).toBeCloseTo(ro,12);expect(b.local[1]).toBeCloseTo(.095,12);
  const c=wrcPhysicalStation("Cu",.4,rm,t,along,around,true)!;
  const d=wrcPhysicalStation("Dl",.4,rm,t,along,around,true)!;
  const theta=Math.asin(.02/ro)+.004/ro;
  expect(c.local[2]).toBeCloseTo(ro*Math.sin(theta),12);expect(d.local[2]).toBeCloseTo(-.095*Math.sin(theta),12);
  expect(c.shearSign).toBe(-1);expect(a.shearSign).toBe(1);
  expect(wrcPhysicalStation("Cu",.4,rm,t,along,around,false)!.radius).toBe(rm);
  expect(wrcPhysicalStation("Cu",.4,rm,t,along,.2,true)).toBeNull();
 });
});
