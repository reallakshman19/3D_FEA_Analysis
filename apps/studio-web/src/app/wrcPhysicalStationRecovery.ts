import {attachmentGeometryKey,composeTransformMat4,transformPointMat4,subVec3,normalizeVec3,wrcPhysicalStation,type Vec3,type FeaStudySpec,type SolidNode,type FeaResultPayload,type VolumeMeshPayload,type WrcPointRow,type WrcPhysicalStationReceipt,type WrcPhysicalSurfaceSample} from "@g3d/core-contracts";
import {stationTensorSampler} from "./physicalStationTensor";
import {stationTensorComponent,stationPlaneIntensity,structuralHotspot,type StationMaterial} from "./elementLocalStationStress";
const locations=["Au","Al","Bu","Bl","Cu","Cl","Du","Dl"] as const;
/** Independent physical-station result, not an analytical polar benchmark.
 * The result displacement/stress is for the actual combined signed loads.
 * When the solve's homogeneous elastic material is explicitly available,
 * recover solid stresses directly; otherwise label nodal recovery honestly. */
export function recoverWrcPhysicalStations(node:SolidNode,study:FeaStudySpec,mesh:VolumeMeshPayload,result:FeaResultPayload,material?:StationMaterial):WrcPhysicalStationReceipt|undefined{
 const sh=study.shellNozzleSettings,m=node.metadata??{};
 if(!sh||sh.hostShape&&sh.hostShape!=="CYLINDER"||m.pvHostShape&&m.pvHostShape!=="CYLINDER"||m.pvAttachments||study.branchFlex||study.trunnionHotspot||!study.loads.some(l=>l.id==="wrc_benchmark_nozzle_tip_wrench"))return;
 const shell=Boolean(mesh.shellMeta?.isShellMesh);if(!shell&&mesh.elementType!=="tet10")return;
 const t=Number(m.pvWtM),rm=Number(m.pvIdM)/2+t/2,xc=Number(m.pvStationM),angle=Number(m.pvAngleDeg??0)*Math.PI/180;
 const pad=Number(m.pvRepadThickM)>0&&Number(m.pvPadOdM)>0,rd=Number(pad?m.pvPadOdM:m.pvNozzleOdM)/2;
 const lug=m.pvAttachmentKind==="lug",along=lug?Number(m.pvLugLengthM)/2:rd,around=lug?Number(m.pvLugWidthM)/2:rd;
 const A=composeTransformMat4(node.transform),p=(q:Vec3)=>transformPointMat4(A,[q[0]+xc,q[1]*Math.cos(angle)-q[2]*Math.sin(angle),q[1]*Math.sin(angle)+q[2]*Math.cos(angle)]),origin=p([0,0,0]),vec=(q:Vec3)=>normalizeVec3(subVec3(p(q),origin));
 if(!Number.isFinite(xc)||!Number.isFinite(angle))return;
 const elastic=(study.analysisType==="linear_static"||study.analysisType==="shell_nozzle")&&!study.thermalSettings?material:undefined;
 const X=vec([1,0,0]),sampler=stationTensorSampler(mesh,result,elastic);
 const sample=(location:WrcPointRow["location"],f:number):WrcPhysicalSurfaceSample|null=>{
  const g=wrcPhysicalStation(location,f,rm,t,along,around,!shell);
  if(!g)return null;
  const target=p(g.local),C=vec(g.circ),hit=sampler(target,location[1]==="u"?"u":"l",origin,X,g.radius,t,shell?t:undefined);
  if(!hit)return null;
  const z=hit.tensor,c=stationTensorComponent(z,C,C)/1e6,l=stationTensorComponent(z,X,X)/1e6,s=g.shearSign*stationTensorComponent(z,C,X)/1e6;
  return [c,l,s].every(Number.isFinite)?{pointM:target,actualPointM:hit.pointM,gapM:hit.gapM,recoveryMethod:hit.method,supportFaces:hit.supportFaces,circumferentialMpa:c,longitudinalMpa:l,shearMpa:s}:null;
 };
 const rows=locations.map(location=>{
  const targets=[.4,1].map(f=>{const g=wrcPhysicalStation(location,f,rm,t,along,around,!shell);return g?p(g.local):null;});
  const samples=[sample(location,.4),sample(location,1)],a=samples[0],b=samples[1];if(!a||!b)return {location,samples,targetPointsM:targets,point:null};
  const c=structuralHotspot(a.circumferentialMpa,b.circumferentialMpa),l=structuralHotspot(a.longitudinalMpa,b.longitudinalMpa),s=structuralHotspot(a.shearMpa,b.shearMpa);
  return {location,samples,targetPointsM:targets,point:{circumferentialMpa:c,longitudinalMpa:l,shearMpa:s,stressIntensityMpa:stationPlaneIntensity(c,l,s)}};
 });
 return {schema:"wrc-physical-stations/1",method:shell?"general-shell":"physical-tet10",location:pad?"PAD_EDGE":"ATTACHMENT",key:JSON.stringify([attachmentGeometryKey(node),study.constraints,study.loads,study.meshSettings]),pressureMode:study.loads.some(l=>l.id==="wrc_benchmark_wetted_pressure")?"open-ended wetted pressure":(study.loads.some(l=>l.kind==="pressure")?"open-ended wetted pressure":"external-only"),rows,
  notes:["Physical 0.4t/1.0t projected toe stations; not the near-rigid WRC polar patch or its first-two-element-ring recovery. Surface plane stress SI excludes radial stress.",
   pad?"Pad edge only; shell/pad junction is not a matched station.":"Actual attachment footprint; weld bead absent.",
   shell?"Shell nodal recovery at matching carrier/thickness; not independent element stress.":elastic?"Element-local Tet10 displacement-gradient stress at the recorded curved surface point.":"Tet10 nodal tensor recovery only; mechanical linear-static material not established for this recovery.",
   "Signed components use the solved combined wrench (and pressure if applied); extrapolation is performed component-wise before intensity. Missing stations remain null; mesh convergence and source geometry require independent confirmation."]};
}
