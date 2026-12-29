import {elementBranchRecovery} from "./branchCentroidRecovery";
import {composeTransformMat4,transformPointMat4,normalizeVec3,subVec3,dotVec3,type Vec3,type SolidNode,type BranchFlexSettings,type FeaResultPayload,type VolumeMeshPayload} from "@g3d/core-contracts";
type Side="run"|"branch";
function projectTensor(s:number[],a:Vec3,b:Vec3){return a[0]*(s[0]*b[0]+s[3]*b[1]+s[5]*b[2])+a[1]*(s[3]*b[0]+s[1]*b[1]+s[4]*b[2])+a[2]*(s[5]*b[0]+s[4]*b[1]+s[2]*b[2]);}
function intensity(s:number[],a:Vec3,b:Vec3){const x=projectTensor(s,a,a),y=projectTensor(s,b,b),t=projectTensor(s,a,b),m=(x+y)/2,r=Math.hypot((x-y)/2,t);return Math.max(Math.abs(m+r),Math.abs(m-r),2*r);}
export function sampleBranchStress(node:SolidNode,s:BranchFlexSettings,mesh:VolumeMeshPayload,result:FeaResultPayload){
 const A=composeTransformMat4(node.transform),p=(v:Vec3)=>transformPointMat4(A,v),v=(q:Vec3)=>normalizeVec3(subVec3(p(q),p([0,0,0]))),angle=Number(node.metadata?.pvAngleDeg??0)*Math.PI/180,c=Math.cos(angle),sn=Math.sin(angle);
 const local=(x:number,y:number,z:number):Vec3=>[x,y*c-z*sn,y*sn+z*c],X=v([1,0,0]),Y=v(local(0,1,0)),Z=v(local(0,0,1));
 const Rm=(s.runOdM-s.runWallM)/2,rt=(s.branchOdM-s.branchWallM)/2,t=s.runWallM,tw=s.branchWallM,xc=s.runLengthM/2,center=p([xc,0,0]);
 const xyz=mesh.nodeCoordsF64,indices=mesh.boundaryTriIndices,solid=!mesh.shellMeta?.isShellMesh,stationCounts={run:0,branch:0},maxSampleDistanceM={run:0,branch:0};let best={intensity:0,side:"run" as Side,surface:"TOP",phi:0,distanceM:0};
 const point=(i:number)=>[xyz[i*3],xyz[i*3+1],xyz[i*3+2]] as Vec3;
 const choose=(target:Vec3,side:Side,rad:number,wall:number)=>{
  // Interpolate only a candidate triangle whose three corners belong to the
  // intended cylindrical wall; reject other-side/weld triangles at junction.
  let bestTri:number[]|undefined,weights:number[]|undefined,dist=Infinity;
  const radius=(q:Vec3)=>{const d=subVec3(q,center),xx=dotVec3(d,X),yy=dotVec3(d,Y),zz=dotVec3(d,Z);return side==="run"?Math.hypot(yy,zz):Math.hypot(xx,zz);};
  const tol=solid?Math.max(1e-6,wall*.02):Math.max(1e-6,wall*.55);
  for(let i=0;i<indices.length;i+=3){
   const ids=[indices[i],indices[i+1],indices[i+2]],q=ids.map(point);
   if(q.some(x=>Math.abs(radius(x)-rad)>tol))continue;
   const u=subVec3(q[1],q[0]),w=subVec3(q[2],q[0]),d=subVec3(target,q[0]),uu=dotVec3(u,u),ww=dotVec3(w,w),uw=dotVec3(u,w),det=uu*ww-uw*uw;
   if(det<1e-24)continue;const b=(dotVec3(d,u)*ww-dotVec3(d,w)*uw)/det,k=(dotVec3(d,w)*uu-dotVec3(d,u)*uw)/det;
   if(b<-.02||k<-.02||b+k>1.02)continue;
   const wt=[1-b-k,b,k],q0=[0,1,2].map(j=>wt.reduce((sum,a,h)=>sum+a*q[h][j],0)) as Vec3,gap=Math.hypot(...subVec3(target,q0));
   if(gap<dist){dist=gap;bestTri=ids;weights=wt;}
  }
  return dist<=wall*.5&&bestTri&&weights?{ids:bestTri,weights,dist}:null;
 };
 for(let i=0;i<32;i++){
  const phi=2*Math.PI*(i+.5)/32,xx=rt*Math.sin(phi),zz=rt*Math.cos(phi),ss=Rm*Math.asin(zz/Rm),len=Math.hypot(ss,xx);
  for(const side of ["run","branch"] as const){
   const theta=(ss+tw*.5*ss/len)/Rm,x=xc+xx+tw*.5*xx/len,foot=Math.sqrt(Rm*Rm-zz*zz),dy=foot+t*.5;
   const a=side==="run"?X:Y,b=side==="run"?v(local(0,-Math.sin(theta),Math.cos(theta))):v(local(Math.cos(phi),0,-Math.sin(phi)));
   for(const sf of ["TOP","BOTTOM"] as const){
    const rad=(side==="run"?Rm:rt)+(solid?(sf==="TOP"?1:-1)*(side==="run"?t:tw)/2:0);
    const target=side==="run"?p(local(x,rad*Math.cos(theta),rad*Math.sin(theta))):p(local(xc+rad*Math.sin(phi),dy,rad*Math.cos(phi)));
    const layer=solid?result.nodalStressTensorPaF32:result.shellStressLayers?.[sf==="TOP"?"top":"bottom"].tensor;if(!layer)continue;
    const match=choose(target,side,rad,side==="run"?t:tw);if(!match)continue;
    const tensor=Array.from({length:6},(_,j)=>match.ids.reduce((sum,id,k)=>sum+layer[6*id+j]*match.weights[k],0)),si=intensity(tensor,a,b);
    stationCounts[side]++;maxSampleDistanceM[side]=Math.max(maxSampleDistanceM[side],match.dist);
    if(si>best.intensity)best={intensity:si,side,surface:sf,phi,distanceM:match.dist};
   }
  }
 }
 const elementRecovery=!solid&&s.connection==="branch"?elementBranchRecovery(mesh,result,center,X,Y,Z,Rm,rt,t,tw,s.momentNm,(phi,side)=>{
  const xx=rt*Math.sin(phi),zz=rt*Math.cos(phi),ss=Rm*Math.asin(zz/Rm),len=Math.hypot(ss,xx);
  const theta=(ss+tw*.5*ss/len)/Rm,x=xx+tw*.5*xx/len,dy=Math.sqrt(Rm*Rm-zz*zz)+t*.5;
  return side==="run"?{theta,axial:x,angle:theta,a:X,b:v(local(0,-Math.sin(theta),Math.cos(theta)))}:{theta,axial:dy,angle:phi,a:Y,b:v(local(Math.cos(phi),0,-Math.sin(phi)))};
 }):undefined;
 const nominal=s.momentNm/(Math.PI*rt*rt*tw),C=best.intensity/nominal;
 return {elementRecovery,candidateC:stationCounts.run&&stationCounts.branch?C:null,candidateSif:stationCounts.run===64&&stationCounts.branch===64?Math.max(1,C/2):null,stationCounts,maxSampleDistanceM,best,expectedStationsPerSide:64,qualified:false,reason:"Provisional EPRI t/2 and T/2 source-station interpolation. Requires all stations and 3-mesh convergence, not weld-line peak or code SIF."};
}
