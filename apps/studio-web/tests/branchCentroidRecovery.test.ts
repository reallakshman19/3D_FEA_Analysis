import {centroidBracket} from "../src/app/branchCentroidRecovery";
import {describe,it,expect} from "vitest";
describe("element-centroid source-station recovery",()=>{
 it("reproduces a linear scalar field exactly without extrapolation",()=>{
  const p=[{id:0,x:-1,y:-1},{id:1,x:1,y:-1},{id:2,x:0,y:1.5}],r=centroidBracket(p)!;
  expect(r).not.toBeNull();
  expect(r.weights.reduce((a,b)=>a+b,0)).toBeCloseTo(1,12);
  const q=r.ids.reduce((v,id,i)=>v+r.weights[i]*(2+3*p[id].x-4*p[id].y),0);
  expect(q).toBeCloseTo(2,12);
 });
 it("holds one-sided and degenerate centroid support",()=>{
  expect(centroidBracket([{id:0,x:1,y:1},{id:1,x:2,y:-1},{id:2,x:1,y:-1}])).toBeNull();
  expect(centroidBracket([{id:0,x:-1,y:0},{id:1,x:0,y:0},{id:2,x:1,y:0}])).toBeNull();
 });
});