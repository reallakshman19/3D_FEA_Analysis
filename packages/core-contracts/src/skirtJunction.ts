import {attachmentGeometryKey} from "./pvAttachment";
import {physicalSectorGeometry,sectorMirrorSupports} from "./axisymmetricSector";
import {J1_DIMENSIONS,vesselSkirtHeadArea,normalOffsetEllipseDistance,type VesselSkirtDimensions} from "./vesselSkirtGeometry";
import {composeTransformMat4,transformPointMat4,normalizeVec3,subVec3,dotVec3,crossVec3,type Vec3} from "./math3d";
import type {FeaStudySpec,Generic3dDocument,SolidNode,TopoEntityRef,ThermalBoundaryCondition} from "./sceneModel";
import type {VolumeMeshPayload} from "./simulationPort";
export function setupSkirtJunction(doc:Generic3dDocument,node:SolidNode,study:FeaStudySpec):FeaStudySpec{
 const sector=physicalSectorGeometry(node);
 if(node.type!=="primitive"||node.op.kind!=="vessel_skirt_junction"||!sector||study.meshSettings.formulation!=="tet10")throw Error("J1 needs the authored exact vessel-skirt physical sector and Tet10.");
 const g=node.op.geometry;if((Object.keys(J1_DIMENSIONS) as (keyof VesselSkirtDimensions)[]).some(k=>Math.abs(g[k]-J1_DIMENSIONS[k])>1e-7))throw Error("J1 source geometry dimensions differ; use exact source dimensions visible in the vessel-skirt form.");
 const mat=doc.materials[node.materialId]?.engineering,k=mat?.thermalConductivityWmK??0;
 if(!mat||mat.youngsModulusPa!==200e9||mat.poissonsRatio!==.3||mat.thermalExpansionCoeff!==11.5e-6||k!==1000)throw Error("Assign exact Skirt J1 elastic reference material (E 200 GPa, nu .30, alpha 11.5e-6, k=1000 W/mK).");
 const A=composeTransformMat4(node.transform),p=(v:Vec3)=>transformPointMat4(A,v),anchor=p([0,0,0]),dir=(v:Vec3)=>normalizeVec3(subVec3(p(v),anchor)),axis=dir([0,1,0]),ray=dir([0,0,1]),w=g.junctionDepthM,H=g.skirtHeightM,ri=g.skirtInsideRadiusM,ro=ri+g.skirtWallM,a=g.insideRadiusM,b=a/2;
 const face=(id:number,point:Vec3,normal:Vec3,qualifier?:string,tol=.001):TopoEntityRef=>({nodeId:node.id,kind:"face",entityId:id,signature:`pt:${p(point).join(",")}|n:${dir(normal).join(",")}|tol:${tol}`+(qualifier?`|${qualifier}|axis:${axis.join(",")}|origin:${anchor.join(",")}`:"")});
 const cylinder=(id:number,r:number,y:number,sign:number)=>face(id,[0,y,r],[0,0,sign],`cylinder_surface:${r}`);
 const phi=Math.PI/4,qr=Math.cos(phi)/a,qz=Math.sin(phi)/b,n=Math.hypot(qr,qz),nr=qr/n,nz=qz/n;
 const ellipse=(id:number,t:number,sign:number)=>face(id,[0,-w-b*Math.sin(phi)-t*nz,a*Math.cos(phi)+t*nr],[0,-sign*nz,sign*nr],`profile_ellipse:${a},${b},${-w},${t}|profile_tol:0.00025`);
 const hot=[cylinder(982001,a,g.shellLengthM/2,-1),cylinder(982002,a,-w/2,-1),ellipse(982003,0,-1)];
 const skirtIn=cylinder(982004,ri,-w-H/2,-1),skirtOut=cylinder(982005,ro,-w-H/2,1),base=face(982006,[0,-w-H,(ri+ro)/2],[0,-1,0]),headOut=ellipse(982007,g.headWallM,1);
 const m=.444/(.3048*Math.sqrt(g.skirtWallM/.0254)),h=k*m*m*g.skirtWallM/2;
 const boundaries:ThermalBoundaryCondition[]=[{id:"J1_hot_vessel_and_head",kind:"fixed_temp",targets:hot,temperatureC:80},
  {id:"J1_inner_skirt_film",kind:"convection",targets:[skirtIn],hWm2K:h,ambientTempC:25},{id:"J1_outer_skirt_film",kind:"convection",targets:[skirtOut],hWm2K:h,ambientTempC:25},
  {id:"J1_adiabatic_outer_head_geometry_witness",kind:"heat_flux",targets:[headOut],fluxWm2:0}];
 const next:FeaStudySpec={...study,analysisType:"coupled_thermal_static",constraints:[{id:"J1_base_axial_only",kind:"sliding",targets:[base],normalOverride:axis},...sectorMirrorSupports(node)],loads:[],thermalSettings:{referenceTempC:25,boundaries},
  radialThermal:undefined,harmonicCylinder:undefined,bucklingCylinder:undefined,branchFlex:undefined,bearingStudy:undefined,trunnionHotspot:undefined,shoeStudy:undefined,shellNozzleSettings:undefined,
  meshSettings:{...study.meshSettings,elementOrder:2,useWrcPolarBenchmark:false}};
 const actionKey=JSON.stringify([next.thermalSettings,next.constraints,next.loads,next.radialThermal]);
 return {...next,skirtBenchmark:{caseId:"J1",geometryKey:attachmentGeometryKey(node),formulation:"tet10",actionKey,origin:p([0,-w,0]),axis:dir([0,-1,0]),ray,innerM:ri,outerM:ro,lengthM:H,k,finM:m,sectorDegrees:sector.degrees,materialKey:JSON.stringify(mat)}};
}
/** Verify physical boundary extents. No film may reach the ring and hot faces
 * must cover all three true inner surfaces. Offset ellipse verified by solver adapter. */
export function validateSkirtJunctionMesh(study:FeaStudySpec,mesh:VolumeMeshPayload){
 const s=study.skirtBenchmark;if(s?.caseId!=="J1")return;
 const bounds=(id:number)=>{const gs=mesh.physicalGroups.filter(g=>g.name==="face_"+id);if(gs.length!==1||gs[0].nodeIndices.length<3)throw Error("J1 physical face "+id+" missing.");let lo=Infinity,hi=-Infinity;
  for(const i of gs[0].nodeIndices){const p=Array.from(mesh.nodeCoordsF64.subarray(3*i,3*i+3)) as Vec3,x=dotVec3(subVec3(p,s.origin),s.axis);lo=Math.min(lo,x);hi=Math.max(hi,x);}
  return [lo,hi];};
 const shell=bounds(982001),ring=bounds(982002),head=bounds(982003),inner=bounds(982004),outer=bounds(982005),base=bounds(982006),headOut=bounds(982007),tol=.001;
 const w=J1_DIMENSIONS.junctionDepthM,L=J1_DIMENSIONS.shellLengthM,b=J1_DIMENSIONS.insideRadiusM/2;
 const exact=(v:number[],a:number,b:number)=>Math.abs(v[0]-a)<=tol&&Math.abs(v[1]-b)<=tol;
 if(!exact(shell,-w-L,-w)||!exact(ring,-w,0)||!exact(head,0,b)||!exact(inner,0,s.lengthM)||!exact(outer,0,s.lengthM)||!exact(base,s.lengthM,s.lengthM)||!exact(headOut,0,b+J1_DIMENSIONS.headWallM))throw Error("J1 hot/film/base surfaces deviate from exact source axial extents; no proxy boundary applied.");
 const angle=(s.sectorDegrees??0)*Math.PI/180,a=J1_DIMENSIONS.insideRadiusM,t=J1_DIMENSIONS.headWallM;
 if(!(angle>0))throw Error("J1 sector angle missing.");
 const expected=[angle*a*L,angle*a*w,vesselSkirtHeadArea(a,b,0,angle),angle*s.innerM*s.lengthM,angle*s.outerM*s.lengthM,angle/2*(s.outerM*s.outerM-s.innerM*s.innerM),vesselSkirtHeadArea(a,b,t,angle)];
 const groups=expected.map((_,i)=>mesh.physicalGroups.find(g=>g.name==="face_"+(982001+i))!);
 const xyz=(j:number)=>Array.from(mesh.nodeCoordsF64.subarray(3*j,3*j+3)) as Vec3,area=(i:number,j:number,k:number)=>Math.hypot(...crossVec3(subVec3(xyz(j),xyz(i)),subVec3(xyz(k),xyz(i))))/2;
 const keys=new Set<string>(),areas=groups.map((g,i)=>{
  const C=g.surfaceTris,n=g.nodesPerSurfaceTri??3;if(!C?.length||C.length%n)throw Error("J1 actual physical surface triangles missing.");
  let value=0;for(let j=0;j<C.length;j+=n){
   const v=Array.from(C.subarray(j,j+n)),key=v.slice(0,3).sort((a,b)=>a-b).join(",");if(keys.has(key))throw Error("J1 thermal/base face areas overlap.");keys.add(key);
   value+=n===6?area(v[0],v[3],v[5])+area(v[3],v[1],v[4])+area(v[5],v[4],v[2])+area(v[3],v[4],v[5]):area(v[0],v[1],v[2]);
  }
  const errorPct=100*Math.abs(value/expected[i]-1);if(errorPct>2)throw Error("J1 source face "+g.name+" area mismatch "+errorPct.toFixed(3)+"%.");
  return {face:g.name,areaM2:value,expectedM2:expected[i],errorPct};
 });
 let maxHeadResidualM=0,maxWitnessGapM=0;
 for(const [g,offset] of [[groups[2],0],[groups[6],t]] as const){
  const rz=Array.from(g.nodeIndices,j=>{const v=subVec3(xyz(j),s.origin),x=dotVec3(v,s.axis);return [Math.hypot(...v.map((p,k)=>p-x*s.axis[k])),-x];});
  for(const [r,z] of rz)maxHeadResidualM=Math.max(maxHeadResidualM,normalOffsetEllipseDistance(a,b,0,offset,r,z));
  for(let i=0;i<=6;i++){const phi=Math.PI*i/12,q=[Math.cos(phi)/a,Math.sin(phi)/b],n=Math.hypot(...q),r=a*Math.cos(phi)+offset*q[0]/n,z=-b*Math.sin(phi)-offset*q[1]/n;
   let gap=Infinity;for(const v of rz)gap=Math.min(gap,Math.hypot(v[0]-r,v[1]-z));maxWitnessGapM=Math.max(maxWitnessGapM,gap);
  }
 }
 if(maxHeadResidualM>.00025||maxWitnessGapM>.05)throw Error("J1 true normal-offset head profile or independent angular witness failed.");
 return {areas,maxHeadResidualM,maxWitnessGapM};
}