import {crossVec3,dotVec3,normalizeVec3,subVec3,type Vec3} from "@g3d/core-contracts";
import {centroidBracket} from "./branchCentroidRecovery";

export interface CarrierFace {
 index:number;
 points:Vec3[];
 thickness?:number;
}
export interface ShellCentroidTensor {tensor:number[];supportM:number;supportFaces:number}

/** Recover an unsmoothed signed tensor using enclosing same-carrier element
 * centroids in the developed cylindrical chart. Eligibility is geometric:
 * all corners on the selected skin, local thickness equal to the station's
 * thickness; no weld/pad averaging or stress-based selection. */
export function recoverCarrierShellTensor(
 faces:CarrierFace[],
 raw:{top:Float32Array;bottom:Float32Array},
 origin:Vec3,axis:Vec3,target:Vec3,radius:number,wall:number,thickness:number,
 skin:"u"|"l",limit:number
):ShellCentroidTensor|null{
 if(!Number.isFinite(thickness)||thickness<=0||radius<=0||wall<=0)return null;
 if(!axis.every(Number.isFinite)||Math.hypot(...axis)<=1e-12)return null;
 const X=normalizeVec3(axis),radial=(p:Vec3)=>{
  const d=subVec3(p,origin),a=dotVec3(d,X);
  return d.map((z,k)=>z-a*X[k]) as Vec3;
 };
 const r0=radial(target);if(!r0.every(Number.isFinite)||Math.hypot(...r0)<=1e-12)return null;
 const Y=normalizeVec3(r0),Z=crossVec3(X,Y);
 if(!Y.every(Number.isFinite)||Math.hypot(...Y)<.9)return null;
 const tol=Math.max(2e-6,wall*.025);
 if(!(limit>0))return null;
 const near:{id:number;x:number;y:number}[]=[],tensors=new Map<number,number[]>();
 for(const f of faces){
  if(f.points.length!==3||f.thickness===undefined||Math.abs(f.thickness-thickness)>1e-7)continue;
  if(f.points.some(p=>Math.abs(Math.hypot(...radial(p))-radius)>tol))continue;
  const c=[0,1,2].map(k=>f.points.reduce((s,p)=>s+p[k]/3,0)) as Vec3;
  const x=dotVec3(subVec3(c,target),X),r=radial(c),y=radius*Math.atan2(dotVec3(r,Z),dotVec3(r,Y));
  if(Math.hypot(x,y)>limit)continue;
  // The raw element surfaces are the positive/negative mesh normal faces.
  // Certified outward geometry avoids mapping an inner value to the physical
  // outer skin on a reversed or malformed face; leave fallback explicit.
  const normal=crossVec3(subVec3(f.points[1],f.points[0]),subVec3(f.points[2],f.points[0]));
  if(dotVec3(normal,r)<=0)continue;
  const data=skin==="u"?raw.top:raw.bottom,tensor=Array.from(data.subarray(6*f.index,6*f.index+6));
  if(tensor.length!==6||!tensor.every(Number.isFinite))continue;
  near.push({id:f.index,x,y});tensors.set(f.index,tensor);
 }
 const exact=near.find(p=>Math.hypot(p.x,p.y)<=1e-10*Math.max(radius,thickness));
 if(exact)return {tensor:tensors.get(exact.id)!,supportM:Math.hypot(exact.x,exact.y),supportFaces:1};
 const bracket=centroidBracket(near);
 if(!bracket||bracket.support>limit)return null;
 const tensor=Array.from({length:6},(_,k)=>bracket.ids.reduce((s,id,i)=>s+tensors.get(id)![k]*bracket.weights[i],0));
 return {tensor,supportM:bracket.support,supportFaces:bracket.ids.length};
}
