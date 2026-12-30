import {describe,it,expect} from "vitest";
import {defaultShoe,type FeaResultPayload,type ShoeMeshProfile,type VolumeMeshPayload} from "@g3d/core-contracts";
import {shoeStressFit} from "../src/app/shoeStressFit";
const d={...defaultShoe(),arrangement:"PARTS" as const,pad:false,plates:[{id:"web-1",kind:"web" as const,xM:0,zM:0,lengthM:.3,thicknessM:.01}]};
const p:ShoeMeshProfile={dimensions:d,innerRadiusM:.127255,hostThicknessM:.00927,lengthM:.95,origin:[0,0,0],axis:[1,0,0],up:[0,1,0],transverse:[0,0,1]},ro=.136525;
const steel={elasticModulusPa:200e9,poissonsRatio:.3};
/** Straight-edged Tet10 block at the top of the pipe wall, x .60 to .72, moved by `u`. */
function block(u:(x:number,y:number,z:number)=>number[],jitter=0){
 const xs=Array.from({length:13},(_,i)=>.6+.01*i),ys=[.127,.13176,ro],zs=Array.from({length:9},(_,i)=>-.04+.01*i),xyz:number[]=[],conn:number[]=[],ids=new Map<string,number>();
 const at=(q:number[])=>{const k=q.map(v=>v.toFixed(7)).join();let i=ids.get(k);if(i===undefined){i=xyz.length/3;ids.set(k,i);xyz.push(...q);}return i;};
 const mid=(a:number[],b:number[])=>a.map((v,k)=>(v+b[k])/2);
 for(let i=0;i<12;i++)for(let j=0;j<2;j++)for(let k=0;k<8;k++){
  const c=(a:number,b:number,g:number)=>[xs[i+a],ys[j+b],zs[k+g]];
  for(const [a,b] of [[[1,0,0],[1,1,0]],[[1,1,0],[0,1,0]],[[0,1,0],[0,1,1]],[[0,1,1],[0,0,1]],[[0,0,1],[1,0,1]],[[1,0,1],[1,0,0]]]){
   let t=[c(0,0,0),c(a[0],a[1],a[2]),c(b[0],b[1],b[2]),c(1,1,1)];const [e,f,g]=[1,2,3].map(n=>t[n].map((v,q)=>v-t[0][q])),det=e[0]*(f[1]*g[2]-f[2]*g[1])-e[1]*(f[0]*g[2]-f[2]*g[0])+e[2]*(f[0]*g[1]-f[1]*g[0]);if(det<0)t=[t[0],t[2],t[1],t[3]];
   conn.push(...t.map(at),...[[0,1],[1,2],[2,0],[0,3],[2,3],[1,3]].map(([m,n])=>at(mid(t[m],t[n]))));
  }
 }
 const n=xyz.length/3,U=Float32Array.from(Array.from({length:n},(_,i)=>u(xyz[3*i],xyz[3*i+1],xyz[3*i+2]).map((v,k)=>v+jitter*Math.sin(37*i+k))).flat());
 return {mesh:{elementType:"tet10",elementConn:Int32Array.from(conn),nodeCoordsF64:Float64Array.from(xyz)} as unknown as VolumeMeshPayload,result:{nodalDisplacementF32:U} as unknown as FeaResultPayload};
}
const at={x:.66,angle:0,radius:ro,component:"axial" as const,wall:.00927,skin:ro};
describe("Smooth weld-toe stress of a Tet10 shoe",()=>{
 it("returns a uniform and a steadily changing stress exactly",()=>{
  const flat=block((x,y,z)=>[1e-4*x,-.3e-4*y,-.3e-4*z]);expect(shoeStressFit(p,flat.mesh,flat.result,steel)!(at)!).toBeCloseTo(20,1);
  // Bending: the axial stress is E·k·(x-.6) and does not depend on the element pattern.
  const k=2e-3,bent=block((x,y,z)=>[k*((x-.6)**2/2+.3*(y*y+z*z)/2),-.3*k*(x-.6)*y,-.3*k*(x-.6)*z]);
  expect(shoeStressFit(p,bent.mesh,bent.result,steel)!(at)!).toBeCloseTo(200e9*k*.06/1e6,0);
 });
 it("gives no value where there is no pipe wall, and none for other elements",()=>{
  const flat=block(x=>[1e-4*x,0,0]);expect(shoeStressFit(p,flat.mesh,flat.result,steel)!({...at,x:.9})).toBeNull();
  expect(shoeStressFit(p,{...flat.mesh,elementType:"tet4"} as VolumeMeshPayload,flat.result,steel)).toBeNull();
 });
});
