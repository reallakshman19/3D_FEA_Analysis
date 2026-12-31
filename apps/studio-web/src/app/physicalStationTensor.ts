import {subVec3,dotVec3,normalizeVec3,type Vec3,type FeaResultPayload,type VolumeMeshPayload} from "@g3d/core-contracts";
import {projectSurfaceTriangle,tet10BoundaryFaceIds} from "./surfaceStationProjection";
import {tet10StationStress,type StationMaterial} from "./elementLocalStationStress";
import {recoverCarrierShellTensor} from "./carrierShellStress";
type Skin="u"|"l";
export type StationRecoveryMethod="tet10-element-gradient"|"tet10-nodal-recovery"|"shell-nodal-recovery"|"shell-element-centroid";
type TensorWitness={tensor:number[];supportFaces:number};
export type PhysicalStationHit=TensorWitness&{gapM:number;pointM:Vec3;method:StationRecoveryMethod;supportM?:number;nodalFallback?:TensorWitness};
/** Two gauges cannot be extrapolated using different recovery methods.
 * If both have an explicit nodal witness, use a coherent nodal fallback
 * rather than silently mixing centroid and nodal stresses. */
export function coherentStationPair(a:PhysicalStationHit|null,b:PhysicalStationHit|null):[PhysicalStationHit|null,PhysicalStationHit|null]{
 if(!a||!b||a.method===b.method)return [a,b];
 const fallback=(h:PhysicalStationHit):PhysicalStationHit|null=>
  h.method==="shell-nodal-recovery"?h:h.method==="shell-element-centroid"&&h.nodalFallback?
   {...h,...h.nodalFallback,method:"shell-nodal-recovery",supportM:undefined}:null;
 return [fallback(a)??a,fallback(b)??b];
}
/** Select the requested cylinder and thickness before geometry-only
 * projection. Physical solids use element-local elastic gradients; shells
 * use bounded unsmoothed centroid interpolation where available and retain
 * the nodal witness separately for coherent comparisons or fallback. */
export function stationTensorSampler(mesh:VolumeMeshPayload,result:FeaResultPayload,material?:StationMaterial){
 const shell=Boolean(mesh.shellMeta?.isShellMesh),xyz=mesh.nodeCoordsF64,tri=mesh.boundaryTriIndices;
 const point=(i:number):Vec3=>[xyz[3*i],xyz[3*i+1],xyz[3*i+2]];
 const faces=Array.from({length:tri.length/3},(_,i)=>{
  const corners=Array.from(tri.slice(i*3,i*3+3)),ids=shell?corners:tet10BoundaryFaceIds(mesh,i,corners);
  return ids?{index:i,corners,ids,points:ids.map(point),thickness:mesh.shellMeta?.elementThicknessesM?.[i]??mesh.shellMeta?.defaultThicknessM}:null;
 }).filter(f=>f!==null);
 const raw=result.shellElementSurfaceTensors;
 const rawValid=Boolean(raw&&raw.top.length===tri.length*2&&raw.bottom.length===raw.top.length);
 return (target:Vec3,skin:Skin,origin:Vec3,axis:Vec3,radius:number,wall:number,thickness?:number,supportLimitM?:number):PhysicalStationHit|null=>{
  if(!target.every(Number.isFinite)||!(radius>0&&wall>0)||!shell&&mesh.elementType!=="tet10")return null;
  if(!axis.every(Number.isFinite)||Math.hypot(...axis)<=1e-12)return null;
  const X=normalizeVec3(axis);
  if(!X.every(Number.isFinite)||Math.hypot(...X)<.9)return null;
  const layer=shell?result.shellStressLayers?.[skin==="u"?"top":"bottom"].tensor:result.nodalStressTensorPaF32;
  const tol=Math.max(2e-6,wall*.025),tie=1e-9*Math.max(radius,wall);
  const radial=(p:Vec3)=>{const d=subVec3(p,origin),a=dotVec3(d,X);return Math.hypot(...d.map((x,k)=>x-a*X[k]));};
  let best:{gapM:number;pointM:Vec3}|null=null,minGap=Infinity;
  const samples:{gapM:number;tensor:number[]}[]=[];
  const eligible:typeof faces=[];
  for(const f of faces){
   if(f.points.slice(0,3).some(p=>Math.abs(radial(p)-radius)>tol))continue;
   if(shell&&thickness!==undefined&&(f.thickness===undefined||Math.abs(f.thickness-thickness)>1e-7))continue;
   if(shell&&rawValid)eligible.push(f);
   // A station on the true cylinder can sit just above the edge between two flat shell facets and miss both.
   const hit=projectSurfaceTriangle(f.points,target,shell?1e-3:undefined);
   if(!hit||hit.gap>wall*.5||hit.gap>minGap+tie)continue;
   let tensor:number[]|null=null;
   if(!shell&&material)tensor=tet10StationStress(mesh,result.nodalDisplacementF32,f.index,f.corners,hit.bary,material);
   else if(layer&&layer.length===xyz.length*2)tensor=Array.from({length:6},(_,k)=>f.ids.reduce((s,i,n)=>s+layer[6*i+k]*hit.wt[n],0));
   // Geometry can support raw shell centroid recovery even when the
   // averaged nodal array is missing. For a solid a valid tensor is needed.
   if(!shell&&(!tensor||!tensor.every(Number.isFinite)))continue;
   if(hit.gap<minGap-tie)samples.length=0;
   if(tensor&&tensor.every(Number.isFinite))samples.push({gapM:hit.gap,tensor});
   if(hit.gap<minGap||!best){minGap=hit.gap;best={gapM:hit.gap,pointM:hit.point};}
  }
  if(!best)return null;
  const matched=samples.filter(s=>s.gapM<=minGap+tie);
  const nodalFallback=matched.length?{tensor:Array.from({length:6},(_,k)=>matched.reduce((s,t)=>s+t.tensor[k],0)/matched.length),supportFaces:matched.length}:undefined;
  if(shell&&raw&&rawValid&&thickness!==undefined){
   const element=recoverCarrierShellTensor(eligible,raw,origin,X,target,radius,wall,thickness,skin,supportLimitM??2*thickness);
   if(element)return {...best,...element,method:"shell-element-centroid",nodalFallback};
  }
  if(!nodalFallback)return null;
  return {...best,...nodalFallback,method:shell?"shell-nodal-recovery":material?"tet10-element-gradient":"tet10-nodal-recovery"};
 };
}
