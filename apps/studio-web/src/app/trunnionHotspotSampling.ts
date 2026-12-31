import {pipeStressFit,TOE_REACH} from "./shoeStressFit";
import {rigidEndMotion} from "./shoeBaseMotion";
import {pipeEndPull} from "./shoeEndPull";
import {composeTransformMat4,transformPointMat4,normalizeVec3,subVec3,toeStation,hotspotStation,type RunPipe,type TrunnionToePlace,type Vec3,type SolidNode,type TrunnionHotspotSettings,type TrunnionHotspotResult,type FeaAnalysisType,type VolumeMeshPayload,type FeaResultPayload,type HotspotSample} from "@g3d/core-contracts";
import {stationTensorSampler,coherentStationPair} from "./physicalStationTensor";
import {stationTensorComponent,structuralHotspot} from "./elementLocalStationStress";
export function sampleTrunnionHotspots(node:SolidNode,s:TrunnionHotspotSettings,mesh:VolumeMeshPayload,result:FeaResultPayload,analysisType?:FeaAnalysisType):TrunnionHotspotResult{
 const m=node.metadata??{},t=Number(m.pvWtM),ri=Number(m.pvIdM)/2,rm=ri+t/2,ro=Number(m.pvNozzleOdM)/2,rt=ro-Number(m.pvNozzleWtM)/2,pad=Number(m.pvRepadThickM),xc=Number(m.pvStationM),angle=Number(m.pvAngleDeg??0)*Math.PI/180,c=Math.cos(angle),sn=Math.sin(angle),A=composeTransformMat4(node.transform),p=(x:Vec3)=>transformPointMat4(A,[x[0]+xc,x[1]*c-x[2]*sn,x[1]*sn+x[2]*c]),vec=(x:Vec3)=>normalizeVec3(subVec3(p(x),p([0,0,0]))),X=vec([1,0,0]),center=p([0,0,0]);
 const shell=Boolean(mesh.shellMeta?.isShellMesh);
 const elastic=analysisType==="linear_static"?{elasticModulusPa:s.elasticModulusPa,poissonsRatio:s.poissonsRatio}:undefined;
 const sample=stationTensorSampler(mesh,result,elastic);
 const outerRadiusM=ri+t,fit=!shell&&elastic?pipeStressFit({origin:p([-xc,0,0]),axis:X,up:vec([0,1,0]),transverse:vec([0,0,1]),outerRadiusM,wallM:t,fromM:xc-ro-8*(t+pad),toM:xc+ro+8*(t+pad),reach:TOE_REACH,covered:(x,z,r)=>Math.hypot(x-xc,z)<ro&&r>ri+t/2},mesh,result,elastic):null;
 const load=s.load,at=(place:TrunnionToePlace|null,skin:"u"|"l",f:number)=>place?toeStation(place,skin,f,rm,t,ro,rt,pad,!shell):hotspotStation(load as Exclude<typeof load,"COMBINED">,skin,f,rm,t,ro,rt,pad,!shell);
 const places:(TrunnionToePlace|null)[]=load==="COMBINED"?["A","B","C","D"]:[null];
 const rows=places.flatMap(place=>(["u","l"] as const).map(skin=>{
  const q0=at(place,skin,.4),axial=q0.direction[0]===1;
  const gauges=([.4,1] as const).map(f=>{
   const q=at(place,skin,f),target=p(q.local),dir=vec(q.direction);
   return {f,target,dir,fitted:fit?.({x:q.local[0]+xc,angle:Math.atan2(q.local[2],q.local[1]),radius:q.radius,component:axial?"axial":"hoop",wall:t+pad,skin:outerRadiusM+pad})??null,hit:sample(target,skin,center,X,q.radius,t,shell?t+pad:undefined)};
  });
  const paired=coherentStationPair(gauges[0].hit,gauges[1].hit);
  const smooth=gauges.every(g=>g.fitted!==null);
  const samples=gauges.map(({f,target,dir,fitted},i)=>{
   const hit=paired[i];if(!hit)return null;
   const stress=smooth?fitted!:stationTensorComponent(hit.tensor,dir,dir)/1e6;
   const value:HotspotSample={pointM:target,distanceM:f*(t+pad),stressMpa:stress,surfaceGapM:hit.gapM,
    recoveryMethod:smooth?"tet10-smooth-fit":hit.method,actualPointM:hit.pointM,supportFaces:hit.supportFaces,supportM:hit.supportM};
   return Number.isFinite(stress)?value:null;
  });
  const rawSamples=shell?gauges.map(({hit,dir})=>hit?.method==="shell-element-centroid"&&hit.supportM!==undefined?{stressMpa:stationTensorComponent(hit.tensor,dir,dir)/1e6,supportM:hit.supportM}:null):undefined;
  const a=samples[0],b=samples[1];
  return {location:q0.location,direction:axial?"total longitudinal":"circumferential",samples,hotSpotMpa:a&&b&&a.recoveryMethod===b.recoveryMethod?structuralHotspot(a.stressMpa,b.stressMpa):null,...(rawSamples?{rawSamples,rawHotSpotMpa:rawSamples[0]&&rawSamples[1]?structuralHotspot(rawSamples[0].stressMpa,rawSamples[1].stressMpa):null}:{})};
 }));
 const pipe:RunPipe={origin:p([-xc,0,0]),axis:X,up:vec([0,1,0]),transverse:vec([0,0,1]),innerRadiusM:ri,hostThicknessM:t,lengthM:Number(m.pvLengthM)};
 const end=load==="COMBINED"?mesh.physicalGroups.find(g=>g.name==="face_900003"):undefined,tip=end&&rigidEndMotion(pipe,[xc-pipe.lengthM/2,0],mesh,result.nodalDisplacementF32,end.nodeIndices);
 const endPullN=s.pressure?pipeEndPull(pipe,mesh,result,["face_900001","face_900002"]):undefined;
 return {key:JSON.stringify(s),method:shell?"centred-shell":"physical-solid",load,rows,...(tip?{tip}:{}),...(endPullN===undefined?{}:{endPullN}),
  notes:[shell?"Centred shell same-carrier signed centroid tensors where supported; consistent nodal fallback otherwise. Mixed recovery methods are not extrapolated.":(elastic?"Smooth fit through the stresses inside the quadratic tetrahedra around each gauge; element-local stress on the intended skin where too few surround it.":"Tet10 nodal tensor recovery; the mechanical linear-static analysis type has not been established for this recovery."),
   "Both finite physical 0.4(T+tp) and 1.0(T+tp) gauges are required; no singular weld-notch peak or weld bead fatigue claim.",
   "A source/station-matched mesh-convergence assessment remains necessary; signs and MPa are retained."]};
}
