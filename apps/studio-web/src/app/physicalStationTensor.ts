import {subVec3,dotVec3,type Vec3,type FeaResultPayload,type VolumeMeshPayload} from "@g3d/core-contracts";
import {projectSurfaceTriangle,tet10BoundaryFaceIds} from "./surfaceStationProjection";
import {tet10StationStress,type StationMaterial} from "./elementLocalStationStress";
type Skin="u"|"l";
export type StationRecoveryMethod="tet10-element-gradient"|"tet10-nodal-recovery"|"shell-nodal-recovery";
export type PhysicalStationHit={tensor:number[];gapM:number;pointM:Vec3;method:StationRecoveryMethod;supportFaces:number};
/** Filter every face on the intended carrier/skin before geometry-only
 * projection, then recover signed tensors. Adjacent coincident matching
 * faces of the same carrier are averaged, not selected by stress magnitude. */
export function stationTensorSampler(mesh:VolumeMeshPayload,result:FeaResultPayload,material?:StationMaterial){
 const shell=Boolean(mesh.shellMeta?.isShellMesh),xyz=mesh.nodeCoordsF64,tri=mesh.boundaryTriIndices;
 const point=(i:number):Vec3=>[xyz[3*i],xyz[3*i+1],xyz[3*i+2]];
 const faces=Array.from({length:tri.length/3},(_,i)=>{
  const corners=Array.from(tri.slice(i*3,i*3+3)),ids=shell?corners:tet10BoundaryFaceIds(mesh,i,corners);
  return ids?{index:i,corners,ids,points:ids.map(point),thickness:mesh.shellMeta?.elementThicknessesM?.[i]??mesh.shellMeta?.defaultThicknessM}:null;
 }).filter(f=>f!==null);
 return (target:Vec3,skin:Skin,origin:Vec3,axis:Vec3,radius:number,wall:number,thickness?:number):PhysicalStationHit|null=>{
  if(!target.every(Number.isFinite)||!(radius>0&&wall>0)||!shell&&mesh.elementType!=="tet10")return null;
  const layer=shell?result.shellStressLayers?.[skin==="u"?"top":"bottom"].tensor:result.nodalStressTensorPaF32;
  const tol=Math.max(2e-6,wall*.025);
  let best:PhysicalStationHit|null=null,minGap=Infinity,tensors:number[][]=[];
  const radial=(p:Vec3)=>{const d=subVec3(p,origin),a=dotVec3(d,axis);return Math.hypot(...d.map((x,k)=>x-a*axis[k]));};
  // The tolerance below resolves numerical ties at an element edge, not a
  // relaxation of admissible station geometry or selection by stress.
  const tie=1e-9*Math.max(radius,wall);
  for(const f of faces){
   if(f.points.slice(0,3).some(p=>Math.abs(radial(p)-radius)>tol))continue;
   if(shell&&thickness!==undefined&&(f.thickness===undefined||Math.abs(f.thickness-thickness)>1e-7))continue;
   const hit=projectSurfaceTriangle(f.points,target);
   if(!hit||hit.gap>wall*.5||hit.gap>minGap+tie)continue;
   let tensor:number[]|null=null,method:StationRecoveryMethod;
   if(!shell&&material){
    tensor=tet10StationStress(mesh,result.nodalDisplacementF32,f.index,f.corners,hit.bary,material);
    method="tet10-element-gradient";
   }else{
    method=shell?"shell-nodal-recovery":"tet10-nodal-recovery";
    if(layer&&layer.length===xyz.length*2)tensor=Array.from({length:6},(_,k)=>f.ids.reduce((s,i,n)=>s+layer[6*i+k]*hit.wt[n],0));
   }
   if(!tensor||!tensor.every(Number.isFinite))continue;
   if(hit.gap<minGap-tie)tensors=[];
   tensors.push(tensor);
   if(hit.gap<minGap||!best){minGap=hit.gap;best={tensor,gapM:hit.gap,pointM:hit.point,method,supportFaces:1};}
  }
  if(!best)return null;
  return {...best,tensor:best.tensor.map((_,k)=>tensors.reduce((s,t)=>s+t[k],0)/tensors.length),supportFaces:tensors.length};
 };
}
