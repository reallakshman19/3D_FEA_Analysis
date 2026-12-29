import {attachmentGeometryKey,composeTransformMat4,transformPointMat4,subVec3,normalizeVec3,wrcPhysicalStation,type Vec3,type FeaStudySpec,type SolidNode,type FeaResultPayload,type VolumeMeshPayload,type WrcPointRow,type WrcPhysicalStationReceipt,type WrcPhysicalSurfaceSample} from "@g3d/core-contracts";
import {stationTensorSampler,coherentStationPair} from "./physicalStationTensor";
import {stationTensorComponent,stationPlaneIntensity,structuralHotspot,type StationMaterial} from "./elementLocalStationStress";
import {auditWrcPhysicalActions} from "./auditWrcPhysicalActions";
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
 const loadReceipt=auditWrcPhysicalActions(study.loads,node.id,p([0,rm,0]),X,vec([0,1,0]),vec([0,0,1]),sh.wrcLoads);
 const rows=locations.map(location=>{
  const gauges=[.4,1].map(f=>{
   const g=wrcPhysicalStation(location,f,rm,t,along,around,!shell);
   if(!g)return null;
   const target=p(g.local),C=vec(g.circ),hit=sampler(target,location[1]==="u"?"u":"l",origin,X,g.radius,t,shell?t:undefined);
   return {g,target,C,hit};
  });
  const targets=gauges.map(a=>a?.target??null),paired=coherentStationPair(gauges[0]?.hit??null,gauges[1]?.hit??null);
  const samples=gauges.map((a,i):WrcPhysicalSurfaceSample|null=>{
   const hit=paired[i];if(!a||!hit)return null;
   const {g,target,C}=a,z=hit.tensor,c=stationTensorComponent(z,C,C)/1e6,l=stationTensorComponent(z,X,X)/1e6,s=g.shearSign*stationTensorComponent(z,C,X)/1e6;
   return [c,l,s].every(Number.isFinite)?{pointM:target,actualPointM:hit.pointM,gapM:hit.gapM,recoveryMethod:hit.method,supportFaces:hit.supportFaces,supportM:hit.supportM,circumferentialMpa:c,longitudinalMpa:l,shearMpa:s}:null;
  });
  const a=samples[0],b=samples[1];if(!a||!b||a.recoveryMethod!==b.recoveryMethod)return {location,samples,targetPointsM:targets,point:null};
  const c=structuralHotspot(a.circumferentialMpa,b.circumferentialMpa),l=structuralHotspot(a.longitudinalMpa,b.longitudinalMpa),s=structuralHotspot(a.shearMpa,b.shearMpa);
  return {location,samples,targetPointsM:targets,point:{circumferentialMpa:c,longitudinalMpa:l,shearMpa:s,stressIntensityMpa:stationPlaneIntensity(c,l,s)}};
 });
 return {schema:"wrc-physical-stations/1",method:shell?"general-shell":"physical-tet10",location:pad?"PAD_EDGE":"ATTACHMENT",key:JSON.stringify([attachmentGeometryKey(node),study.constraints,study.loads,study.meshSettings]),pressureMode:loadReceipt.pressureMode,loadReceipt,rows,
  notes:["Physical 0.4t/1.0t projected toe stations; not the near-rigid WRC polar patch or its first-two-element-ring recovery. Surface plane stress SI excludes radial stress.",
   pad?"Pad edge only; shell/pad junction is not a matched station.":"Actual attachment footprint; weld bead absent.",
   shell?"Shell same-carrier/thickness signed centroid tensors where supported; coherent nodal fallback otherwise.":elastic?"Element-local Tet10 displacement-gradient stress at the recorded curved surface point.":"Tet10 nodal tensor recovery only; mechanical linear-static material not established for this recovery.",
   "Signed stress components are extrapolated before calculating intensity; no mixed-method extrapolation. Missing stations remain null.",
   "Declared action receipt: "+loadReceipt.wrenchStatus+" signed reference wrench; "+loadReceipt.pressureMode+(loadReceipt.additionalLoadIds.length?"; additional loads: "+loadReceipt.additionalLoadIds.join(", "):"")+". This audits study actions, not solved equilibrium.",
   "Mesh convergence and source geometry require independent confirmation."]};
}
