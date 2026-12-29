import {describe,it,expect} from "vitest";
import {calculateShoeHand,type ShoeHandInput} from "@g3d/core-contracts";
const input:ShoeHandInput={plates:[{kind:"web",x:0,z:0,length:200,thickness:8,bothFaces:true}],outerDiameter:220,wall:12,corrosion:1,millTolerancePct:10,height:80,leg:5,W:1000,WL:2000,WC:3000,pressure:.4,Sc:120,Sh:100,factorCold:0,factorHot:1.5,totalLimit:true,thermal:false,shoeAllowable:120};
describe("Explicit empirical shoe screening",()=>{
 it("matches closed-form double parallel line and rectangular section, including pressure wall",()=>{
  const q=calculateShoeHand(input),L=200,t=8,wall=12*.9-1;
  expect(q.wall).toBeCloseTo(wall,12);expect(q.shoeOutline.IL).toBeCloseTo(2*L**3/12,8);expect(q.shoeOutline.IC).toBeCloseTo(2*L*(t/2)**2,8);
  expect(q.section.ZL).toBeCloseTo(t*L**2/6,8);expect(q.section.ZC).toBeCloseTo(L*t**2/6,8);
  expect(q.shoe.SL).toBeCloseTo(1.17*(2000*80/q.shoeOutline.ZL+1.5*1000/(2*L))*Math.sqrt(110)/wall**1.5+.4*110/(2*wall),10);
  expect(q.weld.A).toBeCloseTo(2*(L+t)*5/Math.SQRT2,9);
 });
 it("retains explicit pressure wall beneath a pad and rejects missing/invalid data",()=>{
  const q=calculateShoeHand({...input,pad:{length:250,width:100,thickness:10,millTolerancePct:10}});expect(q.tShoe).toBeCloseTo(q.wall+9,12);
  expect(q.pad!.SL-q.padBending!.SL).toBeCloseTo(.4*110/(2*q.wall),10);
  expect(calculateShoeHand({...input,W:-input.W,WL:-input.WL,WC:-input.WC}).shoe).toEqual(calculateShoeHand(input).shoe);
  expect(()=>calculateShoeHand({...input,corrosion:20})).toThrow("Effective");
  expect(()=>calculateShoeHand({...input,pressure:NaN})).toThrow();
 });
});
