import {composeTransformMat4,transformPointMat4,normalizeVec3,subVec3,hotspotStation,type Vec3,type SolidNode,type TrunnionHotspotSettings,type TrunnionHotspotResult,type FeaAnalysisType,type VolumeMeshPayload,type FeaResultPayload,type HotspotSample} from "@g3d/core-contracts";
import {stationTensorSampler,coherentStationPair} from "./physicalStationTensor";
import {stationTensorComponent,structuralHotspot} from "./elementLocalStationStress";
export function sampleTrunnionHotspots(node:SolidNode,s:TrunnionHotspotSettings,mesh:VolumeMeshPayload,result:FeaResultPayload,analysisType?:FeaAnalysisType):TrunnionHotspotResult{
 const m=node.metadata??{},t=Number(m.pvWtM),ri=Number(m.pvIdM)/2,rm=ri+t/2,ro=Number(m.pvNozzleOdM)/2,rt=ro-Number(m.pvNozzleWtM)/2,pad=Number(m.pvRepadThickM),xc=Number(m.pvStationM),angle=Number(m.pvAngleDeg??0)*Math.PI/180,c=Math.cos(angle),sn=Math.sin(angle),A=composeTransformMat4(node.transform),p=(x:Vec3)=>transformPointMat4(A,[x[0]+xc,x[1]*c-x[2]*sn,x[1]*sn+x[2]*c]),vec=(x:Vec3)=>normalizeVec3(subVec3(p(x),p([0,0,0]))),X=vec([1,0,0]),center=p([0,0,0]);
 const shell=Boolean(mesh.shellMeta?.isShellMesh);
 const elastic=analysisType==="linear_static"?{elasticModulusPa:s.elasticModulusPa,poissonsRatio:s.poissonsRatio}:undefined;
 const sample=stationTensorSampler(mesh,result,elastic);
 const rows=(["u","l"] as const).map(skin=>{
  const q0=hotspotStation(s.load,skin,.4,rm,t,ro,rt,pad,!shell);
  const gauges=([.4,1] as const).map(f=>{
   const q=hotspotStation(s.load,skin,f,rm,t,ro,rt,pad,!shell),target=p(q.local),dir=vec(q.direction);
   return {f,target,dir,hit:sample(target,skin,center,X,q.radius,t,shell?t+pad:undefined)};
  });
  const paired=coherentStationPair(gauges[0].hit,gauges[1].hit);
  const samples=gauges.map(({f,target,dir},i)=>{
   const hit=paired[i];if(!hit)return null;
   const stress=stationTensorComponent(hit.tensor,dir,dir)/1e6;
   const value:HotspotSample={pointM:target,distanceM:f*(t+pad),stressMpa:stress,surfaceGapM:hit.gapM,
    recoveryMethod:hit.method,actualPointM:hit.pointM,supportFaces:hit.supportFaces,supportM:hit.supportM};
   return Number.isFinite(stress)?value:null;
  });
  const rawSamples=shell?gauges.map(({hit,dir})=>hit?.method==="shell-element-centroid"&&hit.supportM!==undefined?{stressMpa:stationTensorComponent(hit.tensor,dir,dir)/1e6,supportM:hit.supportM}:null):undefined;
  const a=samples[0],b=samples[1];
  return {location:q0.location,direction:s.load==="ML"?"total longitudinal":"circumferential",samples,hotSpotMpa:a&&b&&a.recoveryMethod===b.recoveryMethod?structuralHotspot(a.stressMpa,b.stressMpa):null,...(rawSamples?{rawSamples,rawHotSpotMpa:rawSamples[0]&&rawSamples[1]?structuralHotspot(rawSamples[0].stressMpa,rawSamples[1].stressMpa):null}:{})};
 });
 return {key:JSON.stringify(s),method:shell?"centred-shell":"physical-solid",load:s.load,rows,
  notes:[shell?"Centred shell same-carrier signed centroid tensors where supported; consistent nodal fallback otherwise. Mixed recovery methods are not extrapolated.":(elastic?"Element-local quadratic tetrahedron displacement-gradient stress on the intended cylinder skin.":"Tet10 nodal tensor recovery; the mechanical linear-static analysis type has not been established for this recovery."),
   "Both finite physical 0.4(T+tp) and 1.0(T+tp) gauges are required; no singular weld-notch peak or weld bead fatigue claim.",
   "A source/station-matched mesh-convergence assessment remains necessary; signs and MPa are retained."]};
}
