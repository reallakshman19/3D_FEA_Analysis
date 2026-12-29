import {describe,it,expect} from "vitest";
import {trimmedCurveDistance} from "../../../packages/mesher-gmsh/src/trimmedCurveDistance";
import type {GmshApi} from "../../../packages/mesher-gmsh/src/gmshRuntime";
const curve=(point:(t:number)=>number[])=>({model:{getParametrizationBounds:()=>({min:[.178843709108],max:[.185431290892]}),getValue:(_d:number,_e:number,ts:number[])=>({coord:ts.flatMap(point)})}} as unknown as GmshApi);
describe("trimmed physical edge distance",()=>{
 it("binds the finite tip line interior rather than the endpoints",()=>{
  const g=curve(t=>[.73+t-.1821375,.02008244319208,.125756582235]);
  const d=trimmedCurveDistance(g,11)([.73,.02004574295428259,.12576243751379357]);
  expect(d).toBeCloseTo(.0000371643881,10);expect(d).toBeLessThan(.0005);
 });
 it("does not extrapolate an untrimmed line or accept nonfinite geometry",()=>{
  const g=curve(t=>[t,0,0]);expect(trimmedCurveDistance(g,1)([.19,0,0])).toBeCloseTo(.004568709108,10);
  expect(trimmedCurveDistance(curve(()=>[NaN,0,0]),1)([0,0,0])).toBe(Infinity);
 });
});
