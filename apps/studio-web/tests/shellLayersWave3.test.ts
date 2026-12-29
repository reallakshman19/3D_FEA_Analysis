import {describe,it,expect} from "vitest";
import {decodeShellStressLayer,shellSectionTensors} from "@g3d/core-contracts";
describe("Signed shell stress recovery",()=>{
 it("interpolates signed top and bottom tensors before membrane and bending",()=>{
  const layer=(x:number)=>decodeShellStressLayer(Float32Array.from(Array.from({length:3},()=>[x,0,0,0,0,0,x,0,0,Math.abs(x),Math.abs(x),1]).flat()));
  const out=shellSectionTensors({top:layer(20),mid:layer(5),bottom:layer(-10)},[0,1,2],[.2,.3,.5]);
  expect(out.membrane[0]).toBe(5);expect(out.bending[0]).toBe(15);expect(out.top[0]).toBe(20);expect(out.bottom[0]).toBe(-10);
 });
});
