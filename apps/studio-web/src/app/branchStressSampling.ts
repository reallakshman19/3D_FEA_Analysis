import {elementBranchRecovery} from "./branchCentroidRecovery";
import {composeTransformMat4,transformPointMat4,normalizeVec3,subVec3,type Vec3,type SolidNode,type BranchFlexSettings,type FeaResultPayload,type FeaAnalysisType,type VolumeMeshPayload} from "@g3d/core-contracts";
import {stationTensorSampler} from "./physicalStationTensor";
import {stationTensorComponent,stationPlaneIntensity} from "./elementLocalStationStress";
type Side="run"|"branch";
/** EPRI midsurface stations and finite physical solid gauges are deliberately
 * separate. A solid sharp intersection is not a qualified notch stress. */
export function branchStationGeometry(phi:number,Rm:number,rt:number,t:number,tw:number,solid:boolean){
 const R=solid?Rm+t/2:Rm,r=solid?rt+tw/2:rt;
 const xx=r*Math.sin(phi),zz=r*Math.cos(phi),ss=R*Math.asin(zz/R),len=Math.hypot(ss,xx);
 const theta=(ss+tw*.5*ss/len)/R,x=xx+tw*.5*xx/len;
 return {theta,x,dy:Math.sqrt(R*R-zz*zz)+t*.5};
}
export function branchStressCoefficient(peakPa:number,momentNm:number,rt:number,tw:number){
 const nominal=Math.abs(momentNm)/(Math.PI*rt*rt*tw);
 return nominal>0&&Number.isFinite(nominal)&&Number.isFinite(peakPa)?peakPa/nominal:null;
}
export function sampleBranchStress(node:SolidNode,s:BranchFlexSettings,mesh:VolumeMeshPayload,result:FeaResultPayload,analysisType?:FeaAnalysisType){
 const A=composeTransformMat4(node.transform),p=(v:Vec3)=>transformPointMat4(A,v),v=(q:Vec3)=>normalizeVec3(subVec3(p(q),p([0,0,0]))),angle=Number(node.metadata?.pvAngleDeg??0)*Math.PI/180,c=Math.cos(angle),sn=Math.sin(angle);
 const local=(x:number,y:number,z:number):Vec3=>[x,y*c-z*sn,y*sn+z*c],X=v([1,0,0]),Y=v(local(0,1,0)),Z=v(local(0,0,1));
 const Rm=(s.runOdM-s.runWallM)/2,rt=(s.branchOdM-s.branchWallM)/2,t=s.runWallM,tw=s.branchWallM,xc=s.runLengthM/2,center=p([xc,0,0]);
 const solid=!mesh.shellMeta?.isShellMesh,stationCounts={run:0,branch:0},maxSampleDistanceM={run:0,branch:0};
 const elastic=analysisType==="linear_static"?{elasticModulusPa:s.elasticModulusPa,poissonsRatio:s.poissonsRatio}:undefined;
 const sample=stationTensorSampler(mesh,result,elastic);
 let best={intensity:0,side:"run" as Side,surface:"TOP",phi:0,distanceM:0};
 for(let i=0;i<32;i++){
  const phi=2*Math.PI*(i+.5)/32,{theta,x,dy}=branchStationGeometry(phi,Rm,rt,t,tw,solid);
  for(const side of ["run","branch"] as const){
   const a=side==="run"?X:Y,b=side==="run"?v(local(0,-Math.sin(theta),Math.cos(theta))):v(local(Math.cos(phi),0,-Math.sin(phi)));
   const wall=side==="run"?t:tw;
   for(const sf of ["TOP","BOTTOM"] as const){
    const rad=(side==="run"?Rm:rt)+(solid?(sf==="TOP"?1:-1)*wall/2:0);
    const target=side==="run"?p(local(xc+x,rad*Math.cos(theta),rad*Math.sin(theta))):p(local(xc+rad*Math.sin(phi),dy,rad*Math.cos(phi)));
    const hit=sample(target,sf==="TOP"?"u":"l",center,side==="run"?X:Y,rad,wall,solid?undefined:wall);
    if(!hit)continue;
    const z=hit.tensor,si=stationPlaneIntensity(stationTensorComponent(z,a,a),stationTensorComponent(z,b,b),stationTensorComponent(z,a,b));
    if(!Number.isFinite(si))continue;
    stationCounts[side]++;maxSampleDistanceM[side]=Math.max(maxSampleDistanceM[side],hit.gapM);
    if(si>best.intensity)best={intensity:si,side,surface:sf,phi,distanceM:hit.gapM};
   }
  }
 }
 const elementRecovery=!solid&&s.connection==="branch"?elementBranchRecovery(mesh,result,center,X,Y,Z,Rm,rt,t,tw,s.momentNm,(phi,side)=>{
  const {theta,x,dy}=branchStationGeometry(phi,Rm,rt,t,tw,false);
  return side==="run"?{theta,axial:x,angle:theta,a:X,b:v(local(0,-Math.sin(theta),Math.cos(theta)))}:{theta,axial:dy,angle:phi,a:Y,b:v(local(Math.cos(phi),0,-Math.sin(phi)))};
 }):undefined;
 const complete=stationCounts.run===64&&stationCounts.branch===64;
 const C=complete?branchStressCoefficient(best.intensity,s.momentNm,rt,tw):null;
 return {elementRecovery,candidateC:C,candidateSif:C===null?null:Math.max(1,C/2),stationCounts,maxSampleDistanceM,best,expectedStationsPerSide:64,qualified:false,
  reason:solid?"Provisional physical solid finite gauges beyond the actual toe, using "+(elastic?"element-local Tet10 stress":"Tet10 nodal tensor recovery (mechanical analysis type not established)")+"; these gauges are not the EPRI shell midsurface stations or singular weld-line peak. Three meshes/source comparison required.":"Provisional EPRI t/2 and T/2 shell source-station interpolation (nodal recovery; element-centroid diagnostic separate). Requires all stations and three-mesh convergence, not weld-line peak or code SIF."};
}
