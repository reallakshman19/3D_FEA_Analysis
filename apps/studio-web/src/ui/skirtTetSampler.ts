import {crossVec3,dotVec3,subVec3,type Vec3,type VolumeMeshPayload} from "@g3d/core-contracts";
type Tet={ids:number[];xyz:Vec3[];min:Vec3;max:Vec3};
const edges=[[0,1],[1,2],[2,0],[0,3],[2,3],[1,3]];
const dl=[[-1,-1,-1],[1,0,0],[0,1,0],[0,0,1]];
function shape(b:number[]){
 const n=b.map(x=>x*(2*x-1)),d=b.map((x,i)=>dl[i].map(v=>v*(4*x-1)));
 for(const [i,j] of edges){n.push(4*b[i]*b[j]);d.push(dl[i].map((x,k)=>4*(x*b[j]+b[i]*dl[j][k])));}
 return {n,d};
}
function solve3(a:Vec3,b:Vec3,c:Vec3,y:Vec3){
 const det=dotVec3(a,crossVec3(b,c));if(Math.abs(det)<1e-24)return;
 return [dotVec3(y,crossVec3(b,c))/det,dotVec3(y,crossVec3(c,a))/det,dotVec3(y,crossVec3(a,b))/det];
}
function interpolate(t:Tet,p:Vec3){
 let q=solve3(subVec3(t.xyz[1],t.xyz[0]),subVec3(t.xyz[2],t.xyz[0]),subVec3(t.xyz[3],t.xyz[0]),subVec3(p,t.xyz[0]));
 if(!q)return;
 for(let n=0;n<12;n++){
  const b=[1-q[0]-q[1]-q[2],...q],s=shape(b),x=[0,0,0] as Vec3,j=Array.from({length:3},()=>[0,0,0] as Vec3);
  for(let i=0;i<10;i++)for(let k=0;k<3;k++){x[k]+=t.xyz[i][k]*s.n[i];for(let a=0;a<3;a++)j[a][k]+=t.xyz[i][k]*s.d[i][a];}
  const y=subVec3(p,x);
  if(Math.hypot(...y)<1e-9)return b.every(v=>v>=-1e-6&&v<=1+1e-6)?{n:s.n,d:s.d,j}:undefined;
  const delta=solve3(j[0],j[1],j[2],y);if(!delta||delta.some(v=>!Number.isFinite(v)))return;
  q=q.map((v,i)=>v+delta[i]);
 }
}
export function tet10LineSampler(mesh:VolumeMeshPayload,a:Vec3,b:Vec3){
 if(mesh.elementType!=="tet10"||mesh.shellMeta?.isShellMesh)throw Error("A physical Tet10 mesh is required.");
 const candidates:Tet[]=[],P=mesh.nodeCoordsF64,C=mesh.elementConn,lo=a.map((v,i)=>Math.min(v,b[i])),hi=a.map((v,i)=>Math.max(v,b[i]));
 for(let k=0;k<C.length;k+=10){
  const ids=Array.from(C.subarray(k,k+10)),xyz=ids.map(i=>Array.from(P.subarray(3*i,3*i+3)) as Vec3);
  const min=[0,1,2].map(j=>Math.min(...xyz.map(v=>v[j]))-1e-6) as Vec3,max=[0,1,2].map(j=>Math.max(...xyz.map(v=>v[j]))+1e-6) as Vec3;
  if(min.every((v,j)=>v<=hi[j]&&max[j]>=lo[j]))candidates.push({ids,xyz,min,max});
 }
 const locate=(p:Vec3)=>{
  for(const t of candidates){
   if(p.some((v,i)=>v<t.min[i]||v>t.max[i]))continue;
   const shape=interpolate(t,p);if(shape)return {t,shape};
  }
  throw Error("The physical Tet10 mesh does not cover this source sampling line; refine the mesh.");
 };
 const value=(p:Vec3,field:Float64Array|Float32Array,stride:number)=>{
  const {t,shape}=locate(p);
  return Array.from({length:stride},(_,j)=>shape.n.reduce((s,v,i)=>s+v*field[t.ids[i]*stride+j],0));
 };
 return Object.assign(value,{gradient:(p:Vec3,field:Float32Array|Float64Array,stride:number)=>{
  const {t,shape}=locate(p),Jt=Array.from({length:3},(_,j)=>shape.j.map(v=>v[j]) as Vec3);
  const dn=shape.d.map(d=>solve3(Jt[0],Jt[1],Jt[2],d as Vec3));
  if(dn.some(v=>!v))throw Error("Singular Tet10 field gradient.");
  return Array.from({length:stride},(_,j)=>[0,1,2].map(k=>dn.reduce((sum,d,i)=>sum+d![k]*field[t.ids[i]*stride+j],0)));
 }});
}