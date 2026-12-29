import {describe,it,expect} from "vitest";
import {defaultShoe,type QuadraticShoeRequest,type QuadraticTrunnionRequest} from "@g3d/core-contracts";
import {buildQuadraticShoe,shoePhysicalVolume} from "../../../packages/mesher-gmsh/src/quadraticShoeMesh";
import {buildQuadraticTrunnion,trunnionPhysicalVolume} from "../../../packages/mesher-gmsh/src/quadraticTrunnionMesh";
import {buildTrunnionHalf} from "../../../packages/mesher-gmsh/src/quadraticTrunnionHalf";
import {mirrorQuadraticMesh} from "../../../packages/mesher-gmsh/src/quadraticMirror";
describe("conforming physical reflection",()=>{
 it("reflects actual declared EX quarter, exact shared midside plane",()=>{
  const r:QuadraticTrunnionRequest={innerM:.1731/2,outerM:.2287/2,lengthM:1.46,attachmentOuterM:.168275/2,attachmentWallM:.01097,projectionM:.3,padWidthM:.088,padThicknessM:.013,sideDivisions:4,fineRatio:.35,coarseRatio:1.5,wallLayers:2,padLayers:1,tubeLayers:2};
  const v=trunnionPhysicalVolume(r),m=buildQuadraticTrunnion(r,{brepSha256:"test",fullVolumeM3:v,analyticFullVolumeM3:v,faceCount:0,gaugeFaceTags:[],padEdgeMaxGapM:0});
  const half=mirrorQuadraticMesh(m.coordinates,m.cells,0,r.lengthM/2);
  expect(half.cells).toHaveLength(m.cells.length*2);expect(half.boundary.every(f=>!f.nodes.every(n=>half.coordinates[n][0]===r.lengthM/2))).toBe(true);
  expect(half.topology.interiorFaces).toBe(m.topology.interiorFaces*2+m.faces.symX.length);
  console.log("EX half",half.cells.length,half.coordinates.length);
  const full=buildTrunnionHalf(m);expect(full.gauges).toHaveLength(8);expect(full.gauges.filter(q=>q.location==="A")).toHaveLength(4);
  expect(full.gauges.filter(q=>q.location==="A").every(q=>q.pointM[0]<r.lengthM/2&&q.pointM[2]===0&&q.touchingCells.length>0)).toBe(true);
 });
 it("reflects a shoe quarter in either axis as required for signed W/L/C symmetry",()=>{
  const r:QuadraticShoeRequest={innerM:.25451/2,outerM:.27305/2,lengthM:.95,dimensions:defaultShoe(),fineM:.01,coarseM:.04,wallLayers:1,padLayers:1};
  const v=shoePhysicalVolume(r),m=buildQuadraticShoe(r,{brepSha256:"test",fullVolumeM3:v,analyticFullVolumeM3:v,faceCount:0,gaugeFaceTags:[]});
  for(const [axis,datum,count]of [[0,r.lengthM/2,m.faces.symX.length],[2,0,m.faces.symZ.length]] as const){const h=mirrorQuadraticMesh(m.coordinates,m.cells,axis,datum);expect(h.topology.interiorFaces).toBe(m.topology.interiorFaces*2+count);}
 });
});
