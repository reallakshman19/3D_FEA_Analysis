import {describe,it,expect} from "vitest";
import {hotspotStation,type CylindricalNozzleMeshProfile,type FeaMeshSettings,type FeaResultPayload,type SolidNode,type VolumeMeshPayload} from "@g3d/core-contracts";
import {trunnionShellMesh} from "../../../packages/mesher-gmsh/src/trunnionShellMesh";
import {trunnionToeBalls} from "../../../packages/mesher-gmsh/src/trunnionMeshField";
import {stationTensorSampler} from "../src/app/physicalStationTensor";
import {projectSurfaceTriangle} from "../src/app/surfaceStationProjection";
import {trunnionElements,trunnionSize,trunnionStressMesh} from "../src/ui/trunnionStressMesh";
const T=.00927,RO=.136525,A=.08415,B=.00711,profile:CylindricalNozzleMeshProfile={origin:[0,0,0],hostAxis:[1,0,0],attachmentAxis:[0,1,0],stationM:.6,hostOuterRadiusM:RO,hostThicknessM:T,attachmentOuterRadiusM:A,attachmentThicknessM:B,trunnionProjectionM:.2};
const size=(o:object={})=>({outerRadiusM:RO,wallM:T,lengthM:1.2,trunnionRadiusM:A,trunnionWallM:B,padM:0,...o});
describe("Trunnion toe stresses",()=>{
 it("reads the shell for every load on every mesh size",()=>{
  for(const h of [undefined,.004,.0028,.002]){
   const mesh=trunnionShellMesh(profile,{preset:"custom",elementOrder:1,localJunctionElementSizeM:h} as FeaMeshSettings) as VolumeMeshPayload,n=mesh.nodeCoordsF64.length/3;
   const tensor=Float32Array.from({length:6*n},(_,i)=>i%6===0?5e6:0),result={shellStressLayers:{top:{tensor},bottom:{tensor}}} as unknown as FeaResultPayload,read=stationTensorSampler(mesh,result);
   for(const load of ["FA","ML","MC"] as const)for(const skin of ["u","l"] as const)for(const f of [.4,1]){
    const q=hotspotStation(load,skin,f,RO-T/2,T,A,A-B/2,0,false),hit=read([q.local[0]+.6,q.local[1],q.local[2]],skin,[0,0,0],[1,0,0],q.radius,T,T);
    expect(hit?.tensor[0],`${load}${skin} ${f} at ${h}`).toBeCloseTo(5e6,0);
   }
  }
 });
 it("only accepts a near miss when asked to",()=>{
  const flat:[number,number,number][]=[[0,0,0],[1,0,0],[0,1,0]],out:[number,number,number]=[.3,-1e-5,0];
  expect(projectSurfaceTriangle(flat,out)).toBeNull();expect(projectSurfaceTriangle(flat,out,1e-3)!.point[1]).toBeCloseTo(0,12);expect(projectSurfaceTriangle(flat,[.3,-.01,0],1e-3)).toBeNull();
 });
 it("puts small elements at the four reading points and keeps them small on a coarse toe",()=>{
  for(const p of [profile,{...profile,padUnrolledWidthM:.06,padThicknessM:.00927}]){
   const wall=T+(p.padThicknessM??0),fine=trunnionToeBalls(p,.010),coarse=trunnionToeBalls(p,.02),points=(b:typeof fine)=>b.slice(-4);
   expect(points(coarse).every(b=>b.sizeM<=.181*wall)).toBe(true);expect(points(fine)[0].sizeM).toBeLessThanOrEqual(points(coarse)[0].sizeM);expect(coarse[0].sizeM).toBeGreaterThan(fine[0].sizeM);
   for(const load of ["FA","ML","MC"] as const)for(const f of [.4,1]){
    const q=hotspotStation(load,"u",f,RO-T/2,T,A,A-B/2,p.padThicknessM??0,true),at=[q.local[0]+.6,q.local[1],q.local[2]];
    expect(points(fine).some(b=>Math.hypot(...b.centre.map((v,k)=>v-at[k]))<=b.radiusM)).toBe(true);
   }
  }
 });
 it("follows the wall and stays inside the browser's memory on a large pipe",()=>{
  expect(trunnionStressMesh(size(),false)).toMatchObject({preset:"custom",localJunctionElementSizeM:.015,maxElementSizeM:.04});expect(trunnionStressMesh(size(),true).localJunctionElementSizeM).toBeCloseTo(.0028,4);
  for(const q of [size(),size({padM:T}),size({outerRadiusM:.457,wallM:.0127,lengthM:3,trunnionRadiusM:.254}),size({outerRadiusM:.114,wallM:.0278,lengthM:1.46,padM:.013})]){
   const s=trunnionStressMesh(q,false);expect(trunnionElements(q,s.localJunctionElementSizeM!,s.maxElementSizeM!)).toBeLessThan(30_000);
   for(const m of [s,trunnionStressMesh(q,true)]){expect(m.minElementSizeM!).toBeLessThan(m.localJunctionElementSizeM!);expect(m.localJunctionElementSizeM!).toBeLessThanOrEqual(m.maxElementSizeM!);}
  }
 });
 it("is offered for a hollow trunnion only",()=>{
  const node=(o:object)=>({metadata:{pvKind:"nozzle_on_shell",pvAttachmentKind:"trunnion",pvTrunnionConstruction:"HOLLOW",pvIdM:.2545,pvWtM:T,pvLengthM:1.2,pvNozzleOdM:.1683,pvNozzleWtM:B,pvRepadThickM:0,...o}} as unknown as SolidNode);
  expect(trunnionSize(node({}))?.trunnionRadiusM).toBeCloseTo(.08415,9);expect(trunnionSize(node({pvTrunnionConstruction:"SOLID"}))).toBeNull();expect(trunnionSize(node({pvAttachmentKind:"nozzle"}))).toBeNull();
 });
});
