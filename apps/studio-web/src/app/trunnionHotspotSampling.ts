import {pipeStressFit,TOE_REACH} from "./shoeStressFit";
import {rigidEndMotion} from "./shoeBaseMotion";
import {pipeEndPull} from "./shoeEndPull";
import {composeTransformMat4,transformPointMat4,normalizeVec3,subVec3,toeStation,hotspotStation,padEdgeAngle,type RunPipe,type TrunnionToePlace,type Vec3,type SolidNode,type TrunnionHotspotSettings,type TrunnionHotspotResult,type FeaAnalysisType,type VolumeMeshPayload,type FeaResultPayload,type HotspotSample} from "@g3d/core-contracts";
import {stationTensorSampler,coherentStationPair} from "./physicalStationTensor";
import {stationTensorComponent,structuralHotspot} from "./elementLocalStationStress";
/** Reading point beyond the pad's outer edge on the real solid, in pipe walls. */
export function padEdgeStation(place:TrunnionToePlace,skin:"u"|"l",f:number,q:{pipeRadiusM:number;wallM:number;trunnionRadiusM:number;padM:number;padWidthM:number}){
 const R=q.pipeRadiusM,radius=skin==="u"?R:R-q.wallM,along=place==="A"||place==="B",sign=place==="A"||place==="D"?-1:1;
 const s=along?0:sign*(padEdgeAngle(q.trunnionRadiusM,q.padWidthM,R+q.padM)+f*q.wallM/R),x=along?sign*(q.trunnionRadiusM+q.padWidthM+f*q.wallM):0;
 return {local:[x,radius*Math.cos(s),radius*Math.sin(s)] as Vec3,direction:(along?[1,0,0]:[0,-Math.sin(s),Math.cos(s)]) as Vec3,radius,location:`E${place}${skin}`};
}
export function sampleTrunnionHotspots(node:SolidNode,s:TrunnionHotspotSettings,mesh:VolumeMeshPayload,result:FeaResultPayload,analysisType?:FeaAnalysisType):TrunnionHotspotResult{
 const m=node.metadata??{},t=Number(m.pvWtM),ri=Number(m.pvIdM)/2,rm=ri+t/2,ro=Number(m.pvNozzleOdM)/2,rt=ro-Number(m.pvNozzleWtM)/2,pad=Number(m.pvRepadThickM),xc=Number(m.pvStationM),angle=Number(m.pvAngleDeg??0)*Math.PI/180,c=Math.cos(angle),sn=Math.sin(angle),A=composeTransformMat4(node.transform),p=(x:Vec3)=>transformPointMat4(A,[x[0]+xc,x[1]*c-x[2]*sn,x[1]*sn+x[2]*c]),vec=(x:Vec3)=>normalizeVec3(subVec3(p(x),p([0,0,0]))),X=vec([1,0,0]),center=p([0,0,0]);
 const shell=Boolean(mesh.shellMeta?.isShellMesh);
 const elastic=analysisType==="linear_static"?{elasticModulusPa:s.elasticModulusPa,poissonsRatio:s.poissonsRatio}:undefined;
 const sample=stationTensorSampler(mesh,result,elastic);
 const outerRadiusM=ri+t,padWidthM=pad>0?Number(m.pvPadUnrolledWidthM??0):0,turn=padWidthM>0?padEdgeAngle(ro,padWidthM,outerRadiusM+pad):0,edges=s.load==="COMBINED"&&!shell&&padWidthM>0&&turn+2*t/outerRadiusM<Math.PI&&ro+padWidthM+2*t<xc;
 const fitted=(covered:(x:number,z:number,r:number,angle:number)=>boolean)=>!shell&&elastic?pipeStressFit({origin:p([-xc,0,0]),axis:X,up:vec([0,1,0]),transverse:vec([0,0,1]),outerRadiusM,wallM:t,fromM:xc-ro-padWidthM-8*(t+pad),toM:xc+ro+padWidthM+8*(t+pad),reach:TOE_REACH,covered},mesh,result,elastic):null;
 const toeFit=fitted((x,z,r)=>Math.hypot(x-xc,z)<ro&&r>ri+t/2),edgeFit=edges?fitted((x,_z,_r,angle)=>Math.abs(x-xc)<ro+padWidthM&&Math.abs(angle)<turn):null;
 const load=s.load,at=(place:TrunnionToePlace|null,skin:"u"|"l",f:number)=>place?toeStation(place,skin,f,rm,t,ro,rt,pad,!shell):hotspotStation(load as Exclude<typeof load,"COMBINED">,skin,f,rm,t,ro,rt,pad,!shell);
 const all:TrunnionToePlace[]=["A","B","C","D"],places=load==="COMBINED"?[...all.map(place=>({place,edge:false})),...(edges?all.map(place=>({place,edge:true})):[])]:[{place:null,edge:false}];
 const rows=places.flatMap(({place,edge})=>(["u","l"] as const).map(skin=>{
  const wall=edge?t:t+pad,station=(f:number)=>edge?padEdgeStation(place!,skin,f,{pipeRadiusM:outerRadiusM,wallM:t,trunnionRadiusM:ro,padM:pad,padWidthM}):at(place,skin,f),q0=station(.4),axial=q0.direction[0]===1;
  const gauges=([.4,1] as const).map(f=>{
   const q=station(f),target=p(q.local),dir=vec(q.direction);
   return {f,target,dir,fitted:(edge?edgeFit:toeFit)?.({x:q.local[0]+xc,angle:Math.atan2(q.local[2],q.local[1]),radius:q.radius,component:axial?"axial":"hoop",wall,skin:outerRadiusM+wall-t})??null,hit:sample(target,skin,center,X,q.radius,t,shell?t+pad:undefined)};
  });
  const paired=coherentStationPair(gauges[0].hit,gauges[1].hit);
  const smooth=gauges.every(g=>g.fitted!==null);
  const samples=gauges.map(({f,target,dir,fitted},i)=>{
   const hit=paired[i];if(!hit)return null;
   const stress=smooth?fitted!:stationTensorComponent(hit.tensor,dir,dir)/1e6;
   const value:HotspotSample={pointM:target,distanceM:f*wall,stressMpa:stress,surfaceGapM:hit.gapM,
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
   "Both finite physical gauges are required, at 0.4 and 1.0 of the wall with its pad, or of the pipe wall alone beyond a pad edge; no singular weld-notch peak or weld bead fatigue claim.",
   "A source/station-matched mesh-convergence assessment remains necessary; signs and MPa are retained."]};
}
