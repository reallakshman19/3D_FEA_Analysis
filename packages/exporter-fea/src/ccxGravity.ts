import {addVec3,crossVec3,dotVec3,scaleVec3,subVec3,type Vec3,type VolumeMeshPayload} from "@g3d/core-contracts";
import {point} from "./ccxSurfaceLoads";
const edges=[[0,1],[1,2],[2,0],[0,3],[2,3],[1,3]];
const derivatives:Vec3[]=[[-1,-1,-1],[1,0,0],[0,1,0],[0,0,1]];
function tetShape(L:number[],n:number){
 if(n===4)return {N:L,dN:derivatives};
 return {N:[...L.map(l=>l*(2*l-1)),...edges.map(([a,b])=>4*L[a]*L[b])],
 dN:[...L.map((l,i)=>scaleVec3(derivatives[i],4*l-1)),...edges.map(([a,b])=>scaleVec3(addVec3(scaleVec3(derivatives[a],L[b]),scaleVec3(derivatives[b],L[a])),4))]};
}
export function gravityWrench(mesh:VolumeMeshPayload,density:number,g:Vec3,thickness?:number,thicknesses?:number[]|null){
 if(!Number.isFinite(density)||density<0||g.length!==3||!g.every(Number.isFinite))throw Error("Invalid gravity or material density");
 let forceN:Vec3=[0,0,0],momentNm:Vec3=[0,0,0];
 function add(mass:number,p:Vec3){const f=scaleVec3(g,mass);forceN=addVec3(forceN,f);momentNm=addVec3(momentNm,crossVec3(p,f));}
 const shell=!!mesh.shellMeta?.isShellMesh;
 const n=shell?3:mesh.elementType==="tet10"?10:4,conn=shell?mesh.boundaryTriIndices:mesh.elementConn;
 if(conn.length%n)throw Error("Malformed gravity connectivity");
 for(let k=0;k<conn.length;k+=n){
  const p=Array.from(conn.subarray(k,k+n),i=>point(mesh.nodeCoordsF64,i));
  if(shell){
   const t=thicknesses?.[k/n]??thickness;
   if(t===undefined||!Number.isFinite(t)||t<=0)throw Error("Missing gravity section thickness");
   const area=Math.hypot(...crossVec3(subVec3(p[1],p[0]),subVec3(p[2],p[0])))/2;
   if(!(area>0))throw Error("Invalid shell gravity area");
   add(density*t*area,scaleVec3(p.reduce(addVec3),1/3));continue;
  }
  const a=.5854101966249685,b=.1381966011250105;
  const bary=n===4?[[.25,.25,.25,.25]]:[[a,b,b,b],[b,a,b,b],[b,b,a,b],[b,b,b,a]];
  for(const L of bary){
   const {N,dN}=tetShape(L,n);
   const J=[0,1,2].map(j=>p.reduce((sum,x,i)=>addVec3(sum,scaleVec3(x,dN[i][j])),[0,0,0] as Vec3));
   const det=dotVec3(J[0],crossVec3(J[1],J[2]));if(!(det>0))throw Error("Nonpositive gravity Jacobian sample");
   const w=n===4?1/6:1/24,x=p.reduce((sum,p,i)=>addVec3(sum,scaleVec3(p,N[i])),[0,0,0] as Vec3);
   add(det*w*density,x);
  }
 }
 return {forceN,momentNm};
}
