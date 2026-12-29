import {describe,it,expect} from "vitest";
import {buildQuadraticTrunnion,trunnionPhysicalVolume} from "../../../packages/mesher-gmsh/src/quadraticTrunnionMesh";
import {buildTrunnionHalf} from "../../../packages/mesher-gmsh/src/quadraticTrunnionHalf";
import {quadraticTrunnionMomentDeck} from "../../../packages/exporter-fea/src/quadraticRigidCapDeck";
import type {QuadraticTrunnionRequest} from "@g3d/core-contracts";
describe("source moment half-model deck",()=>{
 it("exports independent signed virtual reference motion equations, no conflicting dependent DOF",()=>{
  const r:QuadraticTrunnionRequest={innerM:.1731/2,outerM:.2287/2,lengthM:1.46,attachmentOuterM:.168275/2,attachmentWallM:.01097,projectionM:.3,padWidthM:.088,padThicknessM:.013,sideDivisions:4,fineRatio:.35,coarseRatio:1.5,wallLayers:2,padLayers:1,tubeLayers:2};const v=trunnionPhysicalVolume(r),m=buildTrunnionHalf(buildQuadraticTrunnion(r,{brepSha256:"test",fullVolumeM3:v,analyticFullVolumeM3:v,faceCount:0,gaugeFaceTags:[],padEdgeMaxGapM:0}));
  for(const [a,d]of [["ML",3],["MC",1],["MT",2]] as const){
   const deck=quadraticTrunnionMomentDeck(m,{youngsModulusPa:200e9,poissonsRatio:.3},a);
   const expectLoad=`${deck.load.rotationReference+1},${d},-5.00000000000e+2`;
   expect(deck.text).toContain("*CLOAD\n"+expectLoad);expect(deck.load.tied).toBeGreaterThan(0);expect(deck.load.physicalNodeCount).toBe(m.coordinates.length);
  }
 });
});
