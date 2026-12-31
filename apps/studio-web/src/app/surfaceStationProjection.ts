import {subVec3,dotVec3,type Vec3,type VolumeMeshPayload} from "@g3d/core-contracts";
const edges=[[0,1],[1,2],[2,0],[0,3],[2,3],[1,3]];
function weights(u:number,v:number,quadratic:boolean){const w=1-u-v;return quadratic?[w*(2*w-1),u*(2*u-1),v*(2*v-1),4*w*u,4*u*v,4*v*w]:[w,u,v]}
function interpolate(q:Vec3[],w:number[]):Vec3{return [0,1,2].map(k=>q.reduce((a,v,i)=>a+v[k]*w[i],0)) as Vec3}
/** Condition in coordinates relative to the first corner; exact quadratic
 * surface derivatives avoid world-coordinate cancellation at small elements. */
export function projectSurfaceTriangle(q:Vec3[],target:Vec3,slack=1e-7){
 if(q.length!==3&&q.length!==6||q.some(p=>p.length!==3||!p.every(Number.isFinite))||!target.every(Number.isFinite))return null;
 const local=q.map(p=>subVec3(p,q[0])),d=subVec3(target,q[0]),quad=q.length===6;
 const step=(a:Vec3,b:Vec3,r:Vec3)=>{
  const aa=dotVec3(a,a),ab=dotVec3(a,b),bb=dotVec3(b,b),det=aa*bb-ab*ab;
  if(!(det>1e-12*aa*bb&&aa>0&&bb>0))return null;
  return [(dotVec3(r,a)*bb-dotVec3(r,b)*ab)/det,(dotVec3(r,b)*aa-dotVec3(r,a)*ab)/det];
 };
 const flat=step(local[1],local[2],d);if(!flat)return null;
 let [u,v]=flat;
 if(Math.min(u,v,1-u-v)<-.22)return null;
 if(quad)for(let k=0;k<20;k++){
  const w=1-u-v,p=interpolate(local,weights(u,v,true)),r=subVec3(d,p);
  const a=interpolate(local,[1-4*w,4*u-1,0,4*(w-u),4*v,-4*v]);
  const b=interpolate(local,[1-4*w,0,4*v-1,-4*u,4*u,4*(w-v)]);
  const delta=step(a,b,r);if(!delta)return null;
  if(Math.hypot(...delta)<1e-10)break;
  let scale=1;const before=dotVec3(r,r);
  while(scale>1/1024){
   const next=subVec3(d,interpolate(local,weights(u+scale*delta[0],v+scale*delta[1],true)));
   if(dotVec3(next,next)<before)break;scale/=2;
  }
  if(scale<=1/1024)break;
  u+=scale*delta[0];v+=scale*delta[1];
 }
 let bary=[1-u-v,u,v];
 if(bary.some(z=>!Number.isFinite(z)||z<-slack))return null;
 bary=bary.map(z=>Math.max(0,z));const sum=bary.reduce((s,z)=>s+z,0);bary=bary.map(z=>z/sum);
 const wt=weights(bary[1],bary[2],quad),p=interpolate(local,wt);
 return {wt,bary,point:p.map((x,i)=>x+q[0][i]) as Vec3,gap:Math.hypot(...subVec3(d,p))};
}
export function tet10BoundaryFaceIds(mesh:VolumeMeshPayload,faceIndex:number,cornerIds:number[]):number[]|null{
 const e=mesh.boundaryTriToElement[faceIndex];if(!Number.isInteger(e)||e<0||cornerIds.length!==3||new Set(cornerIds).size!==3)return null;
 const conn=Array.from(mesh.elementConn.slice(10*e,10*e+10));if(conn.length!==10||cornerIds.some(i=>!conn.slice(0,4).includes(i)))return null;
 const ids=[...cornerIds];
 for(const [a,b] of [[0,1],[1,2],[2,0]]){const k=edges.findIndex(([x,y])=>conn[x]===ids[a]&&conn[y]===ids[b]||conn[y]===ids[a]&&conn[x]===ids[b]);if(k>=0)ids.push(conn[4+k]);}
 return ids.length===6?ids:null;
}
