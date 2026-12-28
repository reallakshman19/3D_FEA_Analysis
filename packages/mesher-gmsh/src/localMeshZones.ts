import {validateMeshZone,zoneDistance,type MeshRefinementZone,type MeshZoneAudit,type VolumeMeshPayload,type Vec3} from "@g3d/core-contracts";
import type {GmshApi} from "./gmshRuntime";
export function addZoneFields(gmsh:GmshApi,zones:readonly MeshRefinementZone[],max:number,tags:number[]):number{
 let min=max;for(const z of zones){if(!z.enabled)continue;validateMeshZone(z);if(z.targetSizeM>max)throw Error("Zone element size exceeds global maximum: "+z.name);
 const field=gmsh.model.mesh.field,tag=field.add(z.shape==="sphere"?"Ball":"Box");tags.push(tag);min=Math.min(min,z.targetSizeM);
 const opt=z.shape==="sphere"?{XCenter:z.centerM[0],YCenter:z.centerM[1],ZCenter:z.centerM[2],Radius:z.radiusM}:{
 XMin:z.centerM[0]-z.halfSizeM[0],XMax:z.centerM[0]+z.halfSizeM[0],YMin:z.centerM[1]-z.halfSizeM[1],YMax:z.centerM[1]+z.halfSizeM[1],ZMin:z.centerM[2]-z.halfSizeM[2],ZMax:z.centerM[2]+z.halfSizeM[2]};
 for(const [k,v] of Object.entries({...opt,VIn:z.targetSizeM,VOut:max,Thickness:z.transitionM}))field.setNumber(tag,k,v);
 }return min;
}
export function activateMeshFields(gmsh:GmshApi,tags:number[]){
 if(!tags.length)return;const f=gmsh.model.mesh.field;if(tags.length===1){f.setAsBackgroundMesh(tags[0]);return;}const tag=f.add("Min");f.setNumbers(tag,"FieldsList",tags);f.setAsBackgroundMesh(tag);
}
/** Audit actual corner edges, not mesher target claims. Centroid membership uses
 * the declared zone only (transition region is outside), and reports empty or coarse. */
export function auditMeshZones(mesh:VolumeMeshPayload,zones:readonly MeshRefinementZone[]):MeshZoneAudit[]{
 const shell=mesh.shellMeta?.isShellMesh,conn=shell?mesh.boundaryTriIndices:mesh.elementConn,stride=shell?3:mesh.elementType==="tet10"?10:4,corners=shell?3:4,xyz=mesh.nodeCoordsF64;
 return zones.filter(z=>z.enabled).map(z=>{
  const lengths:number[]=[];let count=0,min=Infinity;
  for(let e=0;e<conn.length/stride;e++){
   const ids=Array.from(conn.slice(e*stride,e*stride+corners)),ps=ids.map(i=>Array.from(xyz.slice(3*i,3*i+3)) as Vec3),c=ps[0].map((_,k)=>ps.reduce((a,p)=>a+p[k],0)/corners) as Vec3;
   if(zoneDistance(z,c)>1e-10)continue;count++;min=Math.min(min,mesh.elementQuality[e]??Infinity);
   for(let a=0;a<corners;a++)for(let b=a+1;b<corners;b++)lengths.push(Math.hypot(...ps[a].map((v,k)=>v-ps[b][k])));
  }
  lengths.sort((a,b)=>a-b);const p90=lengths.length?lengths[Math.floor(.9*(lengths.length-1))]:null,max=lengths.at(-1)??null;
  return {zoneId:z.id,zoneKey:JSON.stringify(z),name:z.name,requestedSizeM:z.targetSizeM,elements:count,edgeP90M:p90,edgeMaxM:max,minShape:Number.isFinite(min)?min:null,status:count===0?"empty":p90!==null&&p90>1.5*z.targetSizeM?"coarse":"resolved"};
 });
}
export function withZoneAudit(mesh:VolumeMeshPayload,zones:readonly MeshRefinementZone[]){return zones.some(z=>z.enabled)?{...mesh,meshZoneAudit:auditMeshZones(mesh,zones)}:mesh;}
