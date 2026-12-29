import {subVec3,dotVec3,type Vec3,type VolumeMeshPayload} from "@g3d/core-contracts";
const edges=[[0,1],[1,2],[2,0],[0,3],[2,3],[1,3]];
function weights(u:number,v:number,quadratic:boolean){const w=1-u-v;return quadratic?[w*(2*w-1),u*(2*u-1),v*(2*v-1),4*w*u,4*u*v,4*v*w]:[w,u,v]}
function interpolate(q:Vec3[],w:number[]):Vec3{return [0,1,2].map(k=>q.reduce((a,v,i)=>a+v[k]*w[i],0)) as Vec3}
export function projectSurfaceTriangle(q:Vec3[],target:Vec3){
 if(q.length!==3&&q.length!==6||q.some(p=>!p.every(Number.isFinite))||!target.every(Number.isFinite))return null;
 const a=subVec3(q[1],q[0]),b=subVec3(q[2],q[0]),d=subVec3(target,q[0]);
 const ab=dotVec3(a,b),aa=dotVec3(a,a),bb=dotVec3(b,b),det=aa*bb-ab*ab;if(det<1e-24)return null;
 let u=(dotVec3(d,a)*bb-dotVec3(d,b)*ab)/det,v=(dotVec3(d,b)*aa-dotVec3(d,a)*ab)/det;
 if(Math.min(u,v,1-u-v)<-.22)return null;
 const quad=q.length===6,h=1e-5;
 if(quad)for(let k=0;k<10;k++){
  const p=interpolate(q,weights(u,v,true)),r=subVec3(target,p),x=subVec3(interpolate(q,weights(u+h,v,true)),interpolate(q,weights(u-h,v,true))).map(z=>z/(2*h)) as Vec3,y=subVec3(interpolate(q,weights(u,v+h,true)),interpolate(q,weights(u,v-h,true))).map(z=>z/(2*h)) as Vec3;
  const xx=dotVec3(x,x),xy=dotVec3(x,y),yy=dotVec3(y,y),dd=xx*yy-xy*xy;if(dd<1e-24)return null;
  const du=(dotVec3(r,x)*yy-dotVec3(r,y)*xy)/dd,dv=(dotVec3(r,y)*xx-dotVec3(r,x)*xy)/dd;u+=du;v+=dv;if(Math.hypot(du,dv)<1e-9)break;
 }
 if(Math.min(u,v,1-u-v)<-1e-5)return null;const wt=weights(u,v,quad),p=interpolate(q,wt);return {wt,bary:[1-u-v,u,v],point:p,gap:Math.hypot(...subVec3(target,p))};
}
export function tet10BoundaryFaceIds(mesh:VolumeMeshPayload,faceIndex:number,cornerIds:number[]):number[]|null{
 const e=mesh.boundaryTriToElement[faceIndex];if(!Number.isInteger(e)||e<0||cornerIds.length!==3||new Set(cornerIds).size!==3)return null;
 const conn=Array.from(mesh.elementConn.slice(10*e,10*e+10));if(conn.length!==10||cornerIds.some(i=>!conn.slice(0,4).includes(i)))return null;
 const ids=[...cornerIds];
 for(const [a,b] of [[0,1],[1,2],[2,0]]){const k=edges.findIndex(([x,y])=>conn[x]===ids[a]&&conn[y]===ids[b]||conn[y]===ids[a]&&conn[x]===ids[b]);if(k>=0)ids.push(conn[4+k]);}
 return ids.length===6?ids:null;
}
