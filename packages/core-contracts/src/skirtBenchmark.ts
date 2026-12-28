import {setupSkirtJunction} from "./skirtJunction";
import {physicalSectorGeometry,sectorMirrorSupports} from "./axisymmetricSector";
import {attachmentGeometryKey} from "./pvAttachment";
import {composeTransformMat4,transformPointMat4,normalizeVec3,subVec3,dotVec3,type Vec3} from "./math3d";
import type {VolumeMeshPayload} from "./simulationPort";
import type {FeaStudySpec,Generic3dDocument,SolidNode,ThermalBoundaryCondition,FeaConstraint,TopoEntityRef} from "./sceneModel";
import type {SkirtCase,SkirtBenchmarkSettings} from "./skirtBenchmarkConfig";
export const SKIRT_SOURCE="WRC_EMP 9969499 · src/app/skirt/skirt-bench.js";
export const T2_SOURCE_F={"T2-K1":0.17782746787481052,"T2-K2.7":0.0659036731555914};
export const T3_SOURCE_FINE=[-209.9209911025149,133.02421972828438,-209.92135044967398,133.02644802220925,-28.9461890077505];
export function finFraction(m:number,L:number,x:number){return Math.cosh(m*(L-x))/Math.cosh(m*L);}
export function thickCylinderStress(a:number,b:number,r:number){
 const L=Math.log(b/a),c=a*a/(b*b-a*a),k=12e-6*200000*100/(2*(1-.3)*L);
 return {radial:k*(-Math.log(b/r)-c*(1-b*b/(r*r))*L),hoop:k*(1-Math.log(b/r)-c*(1+b*b/(r*r))*L),axial:k*(1-2*Math.log(b/r)-2*c*L)};
}
function actions(study:FeaStudySpec){return JSON.stringify([study.thermalSettings,study.constraints,study.loads,study.radialThermal]);}
export function setupSkirtBenchmark(doc:Generic3dDocument,node:SolidNode,study:FeaStudySpec,id:SkirtCase):FeaStudySpec{
 if(id==="J1")return setupSkirtJunction(doc,node,study);
 const n=node.metadata,ri=Number(n?.pvIdM)/2,t=Number(n?.pvWtM),L=Number(n?.pvLengthM),ro=ri+t;
 const isT3=id==="T3",sector=physicalSectorGeometry(node),decay=id==="T4-150"?.150:id==="T4-500"?.500:undefined,f=study.meshSettings.formulation;
 if(sector&&!isT3)throw Error("Current source T2/T4 benchmarks require a full cylinder; T3 supports a physical sector.");
 if(n?.pvKind!=="pipe_spool"||node.transform.scale.some(v=>Math.abs(v-1)>1e-9)||![ri,t,L].every(v=>Number.isFinite(v)&&v>0))
  throw Error("Author an unscaled hollow pipe spool first.");
 if([ri,t,L].some((x,i)=>Math.abs(x-(isT3?[.1,.1,1]:decay?[.995,.01,6*decay]:[.991,.018,3.25])[i])>1e-7))
  throw Error(isT3?"T3 needs ID 200 mm, wall 100 mm, length 1000 mm.":decay?"T4 needs ID 1990 mm, wall 10 mm, length "+(6000*decay)+" mm.":"T2 needs ID 1982 mm, wall 18 mm, length 3250 mm.");
 if(f!=="shell_5dof"&&f!=="tet10"||isT3&&f!=="tet10"||decay&&f!=="shell_5dof")throw Error("Select "+(isT3?"3D Solid Tet10":decay?"5-DOF Shell FE (source midwall condition)":"5-DOF Shell FE or 3D Solid Tet10")+" and reapply.");
 const material="materialId" in node?doc.materials[node.materialId]?.engineering:undefined;
 const k=material?.thermalConductivityWmK??0;
 if(!(k>0)||!Number.isFinite(k))throw Error("Assign a material with explicit conductivity.");
 if((isT3||decay)&&(!material||material.youngsModulusPa!==200e9||material.poissonsRatio!==.3||material.thermalExpansionCoeff!==12e-6))
  throw Error("Assign the exact T3 benchmark reference material (E 200 GPa, nu 0.30, alpha 12e-6).");
 const A=composeTransformMat4(node.transform),p=(v:Vec3)=>transformPointMat4(A,v),origin=p([0,-L/2,0]),
  dir=(v:Vec3)=>normalizeVec3(subVec3(p(v),p([0,0,0]))),axis=dir([0,1,0]),ray=dir([0,0,1]);
 const face=(entityId:number,point:Vec3,norm:Vec3):TopoEntityRef=>({nodeId:node.id,kind:"face",entityId,signature:`pt:${p(point).join(",")}|n:${dir(norm).join(",")}|tol:${t*.15}`});
 const end=face(980001,[0,-L/2,(ri+ro)/2],[0,-1,0]);
 const lateral=(entityId:number,r:number,sign:number)=>{const ref=face(entityId,[0,0,r],[0,0,sign]);return {...ref,signature:ref.signature+(f==="shell_5dof"?`|cylinder:${ri},${(ri+ro)/2}`:`|cylinder_surface:${r}`)+`|axis:${axis.join(",")}|origin:${origin.join(",")}`};};
 const inner=lateral(980002,ri,-1),outer=lateral(980003,ro,1);
 const boundaries:ThermalBoundaryCondition[]=[],constraints:FeaConstraint[]=[];
 let m:number|undefined;
 if(isT3){
  boundaries.push({id:"skirt_T3_inner",kind:"fixed_temp",targets:[inner],temperatureC:100},{id:"skirt_T3_outer",kind:"fixed_temp",targets:[outer],temperatureC:0});
  if(sector)constraints.push({id:"skirt_T3_axial",kind:"sliding",targets:[end],normalOverride:axis},...sectorMirrorSupports(node));
  else constraints.push({id:"skirt_T3_symmetry",kind:"cylindrical",targets:[end],axisOrigin:origin,axisDir:axis,fixAxial:true,fixTangential:true,fixRadial:false});
 }else if(decay){
  boundaries.push({id:"skirt_T4_imposed_hot_top",kind:"fixed_temp",targets:[end],temperatureC:100});
  constraints.push({id:"skirt_T4_top",kind:"cylindrical",targets:[end],axisOrigin:origin,axisDir:axis,fixAxial:true,fixTangential:true,radialDisplacementM:.0012,fixMeridionalSlope:true});
 }else{
  m=.444*(id==="T2-K1"?1:2.7)/(.3048*Math.sqrt(t/.0254));
  const h=k*m*m*t;
  boundaries.push({id:"skirt_T2_hot_top",kind:"fixed_temp",targets:[end],temperatureC:100});
  if(f==="shell_5dof")boundaries.push({id:"skirt_T2_shell_combined_film",kind:"convection",targets:[inner],hWm2K:h,ambientTempC:0});
  else boundaries.push({id:"skirt_T2_inner_film",kind:"convection",targets:[inner],hWm2K:h/2,ambientTempC:0},{id:"skirt_T2_outer_film",kind:"convection",targets:[outer],hWm2K:h/2,ambientTempC:0});
 }
 const next:FeaStudySpec={...study,analysisType:isT3||decay?"coupled_thermal_static":"thermal_steady",constraints,loads:[],
  thermalSettings:{referenceTempC:0,boundaries},radialThermal:undefined,harmonicCylinder:undefined,bucklingCylinder:undefined,
  branchFlex:undefined,bearingStudy:undefined,trunnionHotspot:undefined,shoeStudy:undefined,shellNozzleSettings:undefined,
  meshSettings:{...study.meshSettings,useWrcPolarBenchmark:false,formulation:f,elementOrder:2,shellThicknessM:t}};
 return {...next,skirtBenchmark:{caseId:id,geometryKey:attachmentGeometryKey(node),formulation:f,actionKey:actions(next),
  origin,axis,ray,innerM:ri,outerM:ro,lengthM:L,k,finM:m,decayM:decay,materialKey:JSON.stringify(material)}};
}
export function validateSkirtBenchmark(doc:Generic3dDocument,study:FeaStudySpec){
 const s=study.skirtBenchmark;if(!s)return;
 const n=doc.nodes[study.targetNodeIds[0]],m=n&&"materialId" in n?doc.materials[n.materialId]?.engineering:undefined;
 if(study.targetNodeIds.length!==1||!n||attachmentGeometryKey(n)!==s.geometryKey||s.formulation!==study.meshSettings.formulation||study.meshSettings.elementOrder!==2||s.formulation==="shell_5dof"&&Math.abs((study.meshSettings.shellThicknessM??0)-(s.outerM-s.innerM))>1e-9||
  JSON.stringify(m)!==s.materialKey||actions(study)!==s.actionKey||study.analysisType!==(s.caseId==="T3"||s.caseId==="J1"||s.decayM?"coupled_thermal_static":"thermal_steady"))
  throw Error("Skirt benchmark source contract changed: reapply after geometry/material/formulation or boundary edits, or clear source contract for a custom study.");
}
/** T4 is an explicitly imposed profile, not a computed conduction field. */
export function skirtImposedTemperature(s:SkirtBenchmarkSettings,mesh:VolumeMeshPayload){
 if(!s.decayM||!mesh.shellMeta?.isShellMesh)throw Error("T4 needs a physical shell midsurface.");
 const n=mesh.nodeCoordsF64.length/3,T=new Float64Array(n);let lo=Infinity,hi=-Infinity;
 for(let i=0;i<n;i++){
  const p=Array.from(mesh.nodeCoordsF64.subarray(3*i,3*i+3)) as Vec3,x=dotVec3(subVec3(p,s.origin),s.axis);
  lo=Math.min(lo,x);hi=Math.max(hi,x);T[i]=100*Math.exp(-x/s.decayM);
 }
 if(Math.abs(lo)>1e-6||Math.abs(hi-s.lengthM)>1e-6)throw Error("T4 actual mesh axial extent does not match source.");
 return T;
}