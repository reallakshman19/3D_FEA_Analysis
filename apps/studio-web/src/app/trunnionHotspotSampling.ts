import {composeTransformMat4,transformPointMat4,normalizeVec3,subVec3,dotVec3,hotspotStation,type Vec3,type SolidNode,type TrunnionHotspotSettings,type TrunnionHotspotResult,type VolumeMeshPayload,type FeaResultPayload,type HotspotSample} from "@g3d/core-contracts";
import {projectSurfaceTriangle,tet10BoundaryFaceIds} from "./surfaceStationProjection";
import {trunnionCentroidSample} from "./trunnionCentroidRecovery";
export function sampleTrunnionHotspots(node:SolidNode,s:TrunnionHotspotSettings,mesh:VolumeMeshPayload,result:FeaResultPayload):TrunnionHotspotResult{
 const m=node.metadata??{},t=Number(m.pvWtM),ri=Number(m.pvIdM)/2,rm=ri+t/2,ro=Number(m.pvNozzleOdM)/2,rt=ro-Number(m.pvNozzleWtM)/2,pad=Number(m.pvRepadThickM),xc=Number(m.pvStationM),angle=Number(m.pvAngleDeg??0)*Math.PI/180,c=Math.cos(angle),sn=Math.sin(angle),A=composeTransformMat4(node.transform),p=(x:Vec3)=>transformPointMat4(A,[x[0]+xc,x[1]*c-x[2]*sn,x[1]*sn+x[2]*c]),vec=(x:Vec3)=>normalizeVec3(subVec3(p(x),p([0,0,0]))),X=vec([1,0,0]),Y=vec([0,1,0]),Z=vec([0,0,1]),center=p([0,0,0]);
 const shell=Boolean(mesh.shellMeta?.isShellMesh),xyz=mesh.nodeCoordsF64,tri=mesh.boundaryTriIndices,point=(i:number)=>Array.from(xyz.slice(3*i,3*i+3)) as Vec3;
 const radius=(q:Vec3)=>{const d=subVec3(q,center),xx=dotVec3(d,X);return Math.hypot(...d.map((z,k)=>z-xx*X[k]))};
 const rows=(["u","l"] as const).map(skin=>{
  const q0=hotspotStation(s.load,skin,.4,rm,t,ro,rt,pad,!shell),layer=shell?result.shellStressLayers?.[skin==="u"?"top":"bottom"].tensor:result.nodalStressTensorPaF32;
  const samples=([.4,1] as const).map(f=>{
   const q=hotspotStation(s.load,skin,f,rm,t,ro,rt,pad,!shell),target=p(q.local),dir=vec(q.direction);let best:HotspotSample|null=null;
   if(!layer||!shell&&mesh.elementType!=="tet10")return null;
   for(let j=0;j<tri.length;j+=3){
    const ids=Array.from(tri.slice(j,j+3)),corners=ids.map(point);if(corners.some(v=>Math.abs(radius(v)-q.radius)>Math.max(2e-6,t*.025)))continue;
    if(shell&&Math.abs((mesh.shellMeta?.elementThicknessesM?.[j/3]??t)-(pad+t))>1e-7)continue;
    if(!shell){const face=tet10BoundaryFaceIds(mesh,j/3,ids);if(!face)continue;ids.splice(0,ids.length,...face);}
    const match=projectSurfaceTriangle(ids.map(point),target);if(!match||match.gap>t*.5||best&&match.gap>=best.surfaceGapM)continue;
    const z=Array.from({length:6},(_,k)=>ids.reduce((sum,id,i)=>sum+match.wt[i]*layer[6*id+k],0)),[x,y,w]=dir,stress=(z[0]*x*x+z[1]*y*y+z[2]*w*w+2*(z[3]*x*y+z[4]*y*w+z[5]*x*w))/1e6;
    if(Number.isFinite(stress))best={pointM:target,distanceM:f*(t+pad),stressMpa:stress,surfaceGapM:match.gap};
   }return best;
  });const rawSamples=shell?([.4,1] as const).map(f=>{const q=hotspotStation(s.load,skin,f,rm,t,ro,rt,pad,false);return trunnionCentroidSample(mesh,result,center,X,Y,Z,rm,t,pad,p(q.local),vec(q.direction),skin);}):undefined;
  return {location:q0.location,direction:s.load==="ML"?"total longitudinal":"circumferential",samples,hotSpotMpa:samples[0]&&samples[1]?1.67*samples[0].stressMpa-.67*samples[1].stressMpa:null,...(rawSamples?{rawSamples,rawHotSpotMpa:rawSamples[0]&&rawSamples[1]?1.67*rawSamples[0].stressMpa-.67*rawSamples[1].stressMpa:null}:{})};
 });return {key:JSON.stringify(s),method:shell?"centred-shell":"physical-solid",load:s.load,rows};
}
