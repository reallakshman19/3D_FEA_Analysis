import {describe,it,expect} from "vitest";
import {defaultShoe,type ShoeMeshProfile,type ShoeArrangement,type VolumeMeshPayload,type FeaResultPayload,type PhysicalGroupSet,type Vec3} from "@g3d/core-contracts";
import {shoePhysicalPlan} from "../../../packages/mesher-gmsh/src/shoePhysicalFaces";
import {shoePhysicalMovement} from "../src/app/shoePhysicalMovement";
const profile=(arrangement:ShoeArrangement):ShoeMeshProfile=>({dimensions:{...defaultShoe(),arrangement},innerRadiusM:.127255,hostThicknessM:.00927,lengthM:arrangement==="B"||arrangement==="E"?.86:.85,origin:[0,0,0],axis:[1,0,0],up:[0,1,0],transverse:[0,0,1]});
describe("Unpadded shoe physical source footprint",()=>{
 it("computes independently derived union area and line centroid, without double-counting intersecting plates",()=>{
  for(const [name,area] of [["A",3000],["B",4175],["E",5300],["I",4100],["J",12900]] as const){
   const q=shoePhysicalPlan(profile(name));expect(q.capArea*1e6).toBeCloseTo(area,6);
   expect(q.endArea).toBeCloseTo(Math.PI*(.136525**2-.127255**2),12);
   if(name!=="B")expect(q.sourcePoint[0]).toBeCloseTo(profile(name).lengthM/2,12);
   else {expect(q.sourcePoint[0]).toBeCloseTo(.4703571428571428,12);expect(q.sourcePoint[2]).toBeCloseTo(.0403571428571428,12);}
  }
 });
 it("recovers displacement at the actual source centroid, not nodal mean",()=>{
  const p=profile("B"),q=shoePhysicalPlan(p),target=q.sourcePoint;
  const coords=[[-.1,0,-.03],[-.1,0,.03],[.05,0,.02],[.02,0,.04]].map(a=>a.map((v,k)=>v+target[k]));
  const ug=coords.flatMap(a=>[0,0,3e-5+1e-3*(a[0]-target[0])-2e-3*(a[2]-target[2])]);
  const mesh={nodeCoordsF64:Float64Array.from(coords.flat())} as VolumeMeshPayload,r={nodalDisplacementF32:Float32Array.from(ug)} as FeaResultPayload;
  const g={nodeIndices:Uint32Array.of(0,1,2,3),qualifiedShoeFootprint:{areaM2:q.capArea,centroid:q.centroid,sourcePoint:target}} as PhysicalGroupSet;
  const s={geometryKey:"fixture",direction:"across" as const,forceN:1000,unitDirection:[0,0,1] as Vec3};
  expect(shoePhysicalMovement(p,s,mesh,r,g)).toBeCloseTo(3e-5,10);
 });
});
