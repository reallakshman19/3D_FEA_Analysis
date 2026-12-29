import {describe,it,expect} from "vitest";
import {trunnionShellMesh} from "../../../packages/mesher-gmsh/src/trunnionShellMesh";
import type {Vec3} from "@g3d/core-contracts";
const profile={
 origin:[0,0,0] as Vec3,hostAxis:[1,0,0] as Vec3,attachmentAxis:[0,1,0] as Vec3,
 hostOuterRadiusM:.2287/2,hostThicknessM:.0278,attachmentOuterRadiusM:.168275/2,
 attachmentThicknessM:.01097,stationM:.73,trunnionProjectionM:.3,
};
const edgeKey=(a:number,b:number)=>a<b?a+":"+b:b+":"+a;
describe("closed trunnion conformal radius-scaled saddle",()=>{
 for(const pad of [false,true])for(const aligned of [false,true])for(const h of [.008,.006,.004,.003]){
  it(`EX carrier pad=${pad} source stations=${aligned} h=${h}`,()=>{
   const p={...profile,...(pad?{padUnrolledWidthM:.088,padThicknessM:.013}:{})};
   const mesh=trunnionShellMesh(p,{preset:"custom",elementOrder:1,curvatureRefinement:true,maxElementSizeM:.02,localJunctionElementSizeM:h,alignTrunnionStressRings:aligned});
   const c=mesh.boundaryTriIndices,xyz=mesh.nodeCoordsF64,used=new Set<number>(),edges=new Map<string,number>();
   const add=(a:number,b:number)=>{const k=edgeKey(a,b);edges.set(k,(edges.get(k)??0)+1);};
   for(let i=0;i<c.length;i+=3){const [a,b,d]=c.subarray(i,i+3);used.add(a);used.add(b);used.add(d);add(a,b);add(b,d);add(d,a);}
   const boundary=new Set<string>();
   for(const g of mesh.physicalGroups){
    const seg=g.edgeSegments!;
    for(let j=0;j<seg.length;j+=2)boundary.add(edgeKey(seg[j],seg[j+1]));
   }
   const R=p.hostOuterRadiusM-p.hostThicknessM/2,r=p.attachmentOuterRadiusM-p.attachmentThicknessM/2;
   const saddle=[...edges].filter(([,n])=>n===3);
   const center=Array.from({length:xyz.length/3},(_,i)=>i).find(i=>Math.abs(xyz[3*i]-p.stationM)<1e-10&&Math.abs(xyz[3*i+1]-R)<1e-10&&Math.abs(xyz[3*i+2])<1e-10);
   // Critical falsifiers: refinement quality, free boundaries, conformal weld,
   // exact midsurface radii at every weld node, retained material and center.
   expect(mesh.qualityStats.invertedElementCount).toBe(0);
   expect(mesh.qualityStats.minScaledJacobian).toBeGreaterThan(.2);
   expect(mesh.qualityStats.maxAspectRatio).toBeLessThan(9);
   expect([...edges].every(([k,n])=>n===1?boundary.has(k):n<=3&&!boundary.has(k))).toBe(true);
   expect([...boundary].every(k=>edges.get(k)===1)).toBe(true);
   expect(saddle.length).toBe(mesh.physicalGroups[2].nodeIndices.length);
   for(const [k] of saddle)for(const i of k.split(":").map(Number)){
    expect(Math.hypot(xyz[3*i+1],xyz[3*i+2])).toBeCloseTo(R,10);
    expect(Math.hypot(xyz[3*i]-p.stationM,xyz[3*i+2])).toBeCloseTo(r,10);
   }
   expect([...new Set(mesh.shellMeta?.elementThicknessesM)].sort()).toEqual([p.attachmentThicknessM,p.hostThicknessM,...(pad?[p.hostThicknessM+.013]:[])].sort());
   expect(center).toBeDefined();
   // General falsifiers: no disconnected/orphan vertices, unchanged BC groups.
   expect(used.size).toBe(mesh.qualityStats.nodeCount);
   expect(mesh.physicalGroups.map(g=>g.name)).toEqual(["face_900001","face_900002","face_900003"]);
  });
 }
});
