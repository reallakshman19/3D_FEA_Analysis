import {attachmentGeometryKey,composeTransformMat4,transformPointMat4,subVec3,normalizeVec3,dotVec3,wrcPhysicalStation,type Vec3,type FeaStudySpec,type SolidNode,type FeaResultPayload,type VolumeMeshPayload,type WrcPointRow,type WrcPhysicalStationReceipt,type WrcPhysicalSurfaceSample} from "@g3d/core-contracts";
import {projectSurfaceTriangle,tet10BoundaryFaceIds} from "./surfaceStationProjection";
const locations=["Au","Al","Bu","Bl","Cu","Cl","Du","Dl"] as const;
export function recoverWrcPhysicalStations(node:SolidNode,study:FeaStudySpec,mesh:VolumeMeshPayload,result:FeaResultPayload):WrcPhysicalStationReceipt|undefined{
 const sh=study.shellNozzleSettings,m=node.metadata??{};
 if(!sh||sh.hostShape&&sh.hostShape!=="CYLINDER"||m.pvHostShape&&m.pvHostShape!=="CYLINDER"||m.pvAttachments||study.branchFlex||study.trunnionHotspot||!study.loads.some(l=>l.id==="wrc_benchmark_nozzle_tip_wrench"))return;
 const shell=Boolean(mesh.shellMeta?.isShellMesh);if(!shell&&mesh.elementType!=="tet10")return;
 const t=Number(m.pvWtM),rm=Number(m.pvIdM)/2+t/2,xc=Number(m.pvStationM),angle=Number(m.pvAngleDeg??0)*Math.PI/180;
 const pad=Number(m.pvRepadThickM)>0&&Number(m.pvPadOdM)>0,rd=Number(pad?m.pvPadOdM:m.pvNozzleOdM)/2;
 const lug=m.pvAttachmentKind==="lug",along=lug?Number(m.pvLugLengthM)/2:rd,around=lug?Number(m.pvLugWidthM)/2:rd;
 const A=composeTransformMat4(node.transform),p=(q:Vec3)=>transformPointMat4(A,[q[0]+xc,q[1]*Math.cos(angle)-q[2]*Math.sin(angle),q[1]*Math.sin(angle)+q[2]*Math.cos(angle)]),origin=p([0,0,0]),vec=(q:Vec3)=>normalizeVec3(subVec3(p(q),origin)),X=vec([1,0,0]);
 const xyz=mesh.nodeCoordsF64,tri=mesh.boundaryTriIndices,point=(i:number)=>Array.from(xyz.slice(3*i,3*i+3)) as Vec3;
 const radial=(v:Vec3)=>{const d=subVec3(v,origin),ax=dotVec3(d,X);return Math.hypot(...d.map((n,k)=>n-X[k]*ax));};
 const radii=Float64Array.from({length:xyz.length/3},(_,i)=>radial(point(i)));
 const dirStress=(v:number[],a:Vec3,b:Vec3)=>a[0]*(v[0]*b[0]+v[3]*b[1]+v[5]*b[2])+a[1]*(v[3]*b[0]+v[1]*b[1]+v[4]*b[2])+a[2]*(v[5]*b[0]+v[4]*b[1]+v[2]*b[2]);
 const sample=(location:WrcPointRow["location"],f:number):WrcPhysicalSurfaceSample|null=>{
  const g=wrcPhysicalStation(location,f,rm,t,along,around,!shell),layer=shell?result.shellStressLayers?.[location[1]==="u"?"top":"bottom"].tensor:result.nodalStressTensorPaF32;
  if(!g||!layer||!Number.isFinite(xc))return null;const target=p(g.local),C=vec(g.circ);let best:WrcPhysicalSurfaceSample|null=null;
  for(let j=0;j<tri.length;j+=3){const corners=Array.from(tri.slice(j,j+3));if(corners.some(i=>Math.abs(radii[i]-g.radius)>Math.max(2e-6,t*.025)))continue;
   if(shell&&Math.abs((mesh.shellMeta?.elementThicknessesM?.[j/3]??t)-t)>1e-7)continue;
   const ids=shell?corners:tet10BoundaryFaceIds(mesh,j/3,corners);if(!ids)continue;
   const hit=projectSurfaceTriangle(ids.map(point),target);if(!hit||hit.gap>t*.5||best&&hit.gap>=best.gapM)continue;
   const z=Array.from({length:6},(_,k)=>ids.reduce((sum,id,i)=>sum+hit.wt[i]*layer[6*id+k],0)),c=dirStress(z,C,C)/1e6,l=dirStress(z,X,X)/1e6,s=g.shearSign*dirStress(z,C,X)/1e6;
   if([c,l,s].every(Number.isFinite))best={pointM:target,gapM:hit.gap,circumferentialMpa:c,longitudinalMpa:l,shearMpa:s};
  }return best;
 };
 const rows=locations.map(location=>{const targets=[.4,1].map(f=>{const g=wrcPhysicalStation(location,f,rm,t,along,around,!shell);return g?p(g.local):null;});const samples=[sample(location,.4),sample(location,1)],a=samples[0],b=samples[1];if(!a||!b)return {location,samples,targetPointsM:targets,point:null};
  const c=1.67*a.circumferentialMpa-.67*b.circumferentialMpa,l=1.67*a.longitudinalMpa-.67*b.longitudinalMpa,s=1.67*a.shearMpa-.67*b.shearMpa;
  const avg=(c+l)/2,r=Math.hypot((c-l)/2,s),stressIntensityMpa=Math.max(2*r,Math.abs(avg+r),Math.abs(avg-r));
  return {location,samples,targetPointsM:targets,point:{circumferentialMpa:c,longitudinalMpa:l,shearMpa:s,stressIntensityMpa}};
 });
 return {schema:"wrc-physical-stations/1",method:shell?"general-shell":"physical-tet10",location:pad?"PAD_EDGE":"ATTACHMENT",key:JSON.stringify([attachmentGeometryKey(node),study.constraints,study.loads,study.meshSettings]),pressureMode:study.loads.some(l=>l.id==="wrc_benchmark_wetted_pressure")?"open-ended wetted pressure":(study.loads.some(l=>l.kind==="pressure")?"open-ended wetted pressure":"external-only"),rows,notes:["Physical 0.4t/1.0t projected toe stations; not the near-rigid WRC polar patch or its first-two-element-ring recovery. Surface plane stress SI excludes radial stress.",pad?"Pad edge only; shell/pad junction is not a matched station.":"Actual attachment footprint; weld bead absent.","Missing or poorly supported stations are held. Through-thickness convergence and source geometry require independent confirmation."]};
}
