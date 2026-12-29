import {describe,it,expect} from "vitest";
import {capPhysicalRows, generalizedCapLoads, trunnionHalfAction,physicalTrunnionFlexibilityK} from "@g3d/core-contracts";
describe("source-consistent rigid reference actions",()=>{
 it("transforms signed moments with the axis reflection and half-domain loads",()=>{
  const expected={FA:[0,500,0,0,0,0],ML:[0,0,0,0,0,-500],MC:[0,0,0,-500,0,0],MT:[0,0,0,0,-500,0]};
  for(const a of ["FA","ML","MC","MT"] as const)expect(generalizedCapLoads(trunnionHalfAction(a,[0,1,0]))).toEqual(expected[a]);
 });
 it("maps each lever arm to exact rigid displacement and enforces power conjugacy",()=>{
  const k=trunnionHalfAction("ML",[0,1,0]);const p:[number,number,number]=[.2,1,.3],q=[.001,0,0,0,0,.02],rows=capPhysicalRows(p,k);
  const u=rows.map(r=>r.reduce((s,v,j)=>s+v*q[j],0));expect(u[0]).toBeCloseTo(.001);expect(u[1]).toBeCloseTo(.004);expect(u[2]).toBeCloseTo(0);
  const f=[1,2,3],generalized=Array.from({length:6},(_,j)=>rows.reduce((s,r,i)=>s+r[j]*f[i],0));expect(generalized.reduce((s,v,j)=>s+v*q[j],0)).toBeCloseTo(f.reduce((s,v,i)=>s+v*u[i],0),12);
 });
 it("uses original source beam terms and normalized signed rotations",()=>{
  const r={innerM:.1731/2,outerM:.2287/2,lengthM:1.46,attachmentOuterM:.168275/2,attachmentWallM:.01097,projectionM:.3};
  for(const [a,i]of [["ML",2],["MC",0],["MT",1]] as const){const {beamRotationRad}=physicalTrunnionFlexibilityK(r,200e9,.3,a,[0,0,0]);const q:[number,number,number]=[0,0,0];q[i]=-beamRotationRad;
   expect(physicalTrunnionFlexibilityK(r,200e9,.3,a,q).k).toBeCloseTo(0,10);
  }
 });
});
