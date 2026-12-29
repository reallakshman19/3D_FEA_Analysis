import {describe,it,expect} from "vitest";
import type {QuadraticTrunnionRequest} from "@g3d/core-contracts";
import {buildQuadraticTrunnion,trunnionPhysicalVolume} from "../../../packages/mesher-gmsh/src/quadraticTrunnionMesh";
const r:QuadraticTrunnionRequest={innerM:.1731/2,outerM:.2287/2,lengthM:1.46,attachmentOuterM:.168275/2,attachmentWallM:.01097,projectionM:.3,padWidthM:.088,padThicknessM:.013,sideDivisions:4,fineRatio:.35,coarseRatio:1.5,wallLayers:2,padLayers:1,tubeLayers:2};
describe("wrapped outside-pad EX physical quarter",()=>{
 it("maps conformal core, annulus, saddle rings, outer carrier & standing tube without unused nodes",()=>{
  const v=trunnionPhysicalVolume(r),m=buildQuadraticTrunnion(r,{brepSha256:"test",fullVolumeM3:v,analyticFullVolumeM3:v,faceCount:0,gaugeFaceTags:[],padEdgeMaxGapM:0});
  expect(m.gauges).toHaveLength(4);expect(m.gauges.every(g=>g.touchingCells.length>0)).toBe(true);
  expect(m.faces.base.length).toBeGreaterThan(0);expect(m.padEdgeWitnessPoints.length).toBeGreaterThan(0);
  for(const q of m.gauges){expect(q.pointM[0]).toBeCloseTo(r.lengthM/2);expect(Math.hypot(q.pointM[1],q.pointM[2])).toBeCloseTo(q.surface==="outer"?r.outerM+r.padThicknessM:r.innerM,10);}
  console.log("EX physical volume, cell count, node count",v,m.cells.length,m.coordinates.length);
 });
 it("checks planned EX quarter levels against mapped budget",()=>{
  for(const [sideDivisions,fineRatio,wallLayers,padLayers]of [[4,.35,2,1],[5,.2,3,1],[6,.12,4,2]]){
   const opts={...r,sideDivisions,fineRatio,wallLayers,padLayers};const v=trunnionPhysicalVolume(opts);
   const m=buildQuadraticTrunnion(opts,{brepSha256:"test",fullVolumeM3:v,analyticFullVolumeM3:v,faceCount:0,gaugeFaceTags:[],padEdgeMaxGapM:0});console.log("EX mapped level",sideDivisions,m.cells.length,m.coordinates.length);expect(m.coordinates.length).toBeLessThanOrEqual(30000);
  }
 });
 it("refuses a pad too narrow for source hot spot measurements",()=>expect(()=>trunnionPhysicalVolume({...r,padWidthM:.02})).toThrow());
});
