import {describe,it,expect} from "vitest";
import type {EvaluateNodeResult} from "@g3d/core-contracts";
import {faceWitnesses} from "../src/ui/faceWitnesses";
const m:EvaluateNodeResult={mesh:{positions:new Float32Array([1,0,0,2,0,0,1,1,0,1,0,1,2,0,1,1,1,1]),indices:new Uint32Array([0,1,2,3,4,5]),normals:new Float32Array([0,0,1,0,0,1,0,0,1,0,0,1,0,0,1,0,0,1]),faceGroupIds:new Uint32Array([7,8])},topology:{faces:[{faceId:7,surfaceKind:"plane",areaM2:.5,centroid:[0,0,0]},{faceId:8,surfaceKind:"plane",areaM2:.5,centroid:[0,0,1]},{faceId:9,surfaceKind:"plane",areaM2:.5,centroid:[0,0,2]}],edges:[]},invariants:{watertight:false,manifold:true,triangleCount:2,volumeM3:0,surfaceAreaM2:1,boundsMin:[1,0,0],boundsMax:[2,1,1]},contentHash:"test"};
describe("Exact CAD face selection witness",()=>{
 it("picks a real triangle point and exact grouped face, not an off-face centroid",()=>{const v=faceWitnesses("node",m);expect(v.map(x=>x.hit.faceId)).toEqual([7,8]);expect(v[0].hit.worldPoint).toEqual([4/3,1/3,0]);expect(v[0].hit.worldNormal).toEqual([0,0,1]);expect(v[0].centroid).toEqual([0,0,0]);});
 it("refuses inconsistent face groups and absent topology",()=>{expect(faceWitnesses("node",{...m,topology:undefined})).toEqual([]);expect(faceWitnesses("node",{...m,mesh:{...m.mesh,faceGroupIds:new Uint32Array(1)}})).toEqual([])});
});
