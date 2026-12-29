import {describe,it,expect} from "vitest";
import {quadraticBenchmarkQuantities,type QuadraticExport,type QuadraticRuntimeResult} from "@g3d/core-contracts";
describe("source-linked quadratic presentation",()=>{
 it("uses signed analytic torsion, not magnitude or a stored answer",()=>{
  const mesh={schema:"g3d-quadratic-spool/1",request:{center:[0,0,0],outerM:1,lengthM:2},coordinates:[[1,-1,0],[1,1,0]],faces:{start:[{nodes:[0]}]}};
  const e={receipt:{mesh,load:{torqueNm:1000,expectedTwistRad:.01}}} as unknown as QuadraticExport;
  const r={displacements:new Float64Array([0,0,0,0,0,-.009]),internalForces:new Float64Array([0,0,1000,0,0,0])} as QuadraticRuntimeResult;
  const q=quadraticBenchmarkQuantities(e,r).quantities;expect(q[0].value).toBeCloseTo(.009);expect(q[0].errorPct).toBeCloseTo(10);expect(q[1].value).toBe(-1000);expect(q[1].errorPct).toBe(0);
  r.displacements[5]=.009;expect(quadraticBenchmarkQuantities(e,r).quantities[0].errorPct).toBeCloseTo(190);
 });
});
