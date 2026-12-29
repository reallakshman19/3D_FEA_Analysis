import type {Vec3} from "./math3d";
export interface MeshRefinementZone{
 id:string;name:string;enabled:boolean;shape:"sphere"|"box";centerM:Vec3;radiusM:number;halfSizeM:Vec3;targetSizeM:number;transitionM:number;targetNodeId:string;geometryKey:string;
}
export interface MeshZoneAudit{zoneId:string;zoneKey:string;name:string;requestedSizeM:number;elements:number;edgeP90M:number|null;edgeMaxM:number|null;minShape:number|null;status:"resolved"|"coarse"|"empty"}
export function meshZoneGeometryKey(doc:{nodes:Record<string,unknown>},nodeId:string):string{
 const seen=new Set<string>();
 function tree(id:string):unknown{
  if(seen.has(id))return id;seen.add(id);const n=doc.nodes[id] as {transform:unknown;type:string;op?:unknown;booleanOp?:unknown;operandIds?:string[];modifiers?:unknown;metadata?:Record<string,unknown>}|undefined;if(!n)return ["missing",id];
  const meta=Object.entries(n.metadata??{}).sort(([a],[b])=>a.localeCompare(b));
  return [id,n.transform,n.type,n.type==="primitive"?n.op:n.type==="boolean"?[n.booleanOp,(n.operandIds??[]).map(tree)]:n.type==="imported_mesh"?n:undefined,n.modifiers,meta];
 }
 const s=JSON.stringify(tree(nodeId));let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}
 return "mesh-zone-v1:"+s.length+":"+(h>>>0).toString(16);
}
export function validateMeshZone(z:MeshRefinementZone){
 if(!["sphere","box"].includes(z.shape)||!z.id||!z.targetNodeId||!z.geometryKey||z.centerM.length!==3||!z.centerM.every(Number.isFinite)||!Number.isFinite(z.targetSizeM)||z.targetSizeM<=0||!Number.isFinite(z.transitionM)||z.transitionM<0||z.shape==="sphere"&&(!Number.isFinite(z.radiusM)||z.radiusM<=0)||z.shape==="box"&&(z.halfSizeM.length!==3||z.halfSizeM.some(h=>!Number.isFinite(h)||h<=0)))throw Error("Invalid mesh zone: "+z.name);
}
export function zoneDistance(z:MeshRefinementZone,p:Vec3){
 return z.shape==="sphere"?Math.max(0,Math.hypot(...p.map((v,i)=>v-z.centerM[i]))-z.radiusM):Math.hypot(...p.map((v,i)=>Math.max(0,Math.abs(v-z.centerM[i])-z.halfSizeM[i])));
}
export function zoneTarget(z:MeshRefinementZone,p:Vec3,global:number){const d=zoneDistance(z,p);return !z.enabled||d>z.transitionM?global:z.transitionM>0?Math.min(global,z.targetSizeM+(global-z.targetSizeM)*d/z.transitionM):Math.min(global,z.targetSizeM);}
