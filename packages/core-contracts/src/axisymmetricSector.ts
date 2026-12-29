import {composeTransformMat4,transformPointMat4,subVec3,normalizeVec3,dotVec3,crossVec3,type Vec3} from "./math3d";
import type {FeaConstraint,FeaStudySpec,SolidNode} from "./sceneModel";
import {validateVesselSkirtGeometry,vesselSkirtVolume,vesselSkirtRadii} from "./vesselSkirtGeometry";
import type {VolumeMeshPayload} from "./simulationPort";
export interface PhysicalSectorGeometry{
 degrees:number;origin:Vec3;axis:Vec3;ray:Vec3;transverse:Vec3;anchorRadiusM:number;anchorYM:number;expectedVolumeM3:number;radiusM:number;
}
export function physicalSectorGeometry(node:SolidNode):PhysicalSectorGeometry|undefined{
 const deg=node.metadata?.pvSectorAngleDeg;if(deg===undefined)return;
 if(typeof deg!=="number"||!Number.isFinite(deg)||deg<2||deg>30||node.type!=="primitive"||(node.op.kind!=="revolve"&&node.op.kind!=="vessel_skirt_junction")||node.op.physicalSectorDeg!==deg||node.transform.scale.some(v=>Math.abs(v-1)>1e-9))throw Error("Physical sector must be an explicitly authored unscaled revolve with matching angle.");
 if(node.op.kind==="vessel_skirt_junction"){
  const g=node.op.geometry;validateVesselSkirtGeometry(g);
  const A=composeTransformMat4(node.transform),p=(v:Vec3)=>transformPointMat4(A,v),origin=p([0,0,0]),dir=(v:Vec3)=>normalizeVec3(subVec3(p(v),origin));
  return {degrees:deg,origin,axis:dir([0,1,0]),ray:dir([0,0,1]),transverse:dir([1,0,0]),anchorRadiusM:g.skirtInsideRadiusM+g.skirtWallM/2,anchorYM:-g.junctionDepthM-g.skirtHeightM/2,expectedVolumeM3:vesselSkirtVolume(g)*deg/360,radiusM:vesselSkirtRadii(g).ringOuter};
 }
 const ri=Number(node.metadata?.pvIdM)/2,t=Number(node.metadata?.pvWtM),L=Number(node.metadata?.pvLengthM),ro=ri+t;
 if(node.metadata?.pvKind!=="pipe_spool"||![ri,t,L].every(v=>Number.isFinite(v)&&v>0))throw Error("No qualified sector meridian geometry.");
 const A=composeTransformMat4(node.transform),p=(v:Vec3)=>transformPointMat4(A,v),origin=p([0,0,0]),dir=(v:Vec3)=>normalizeVec3(subVec3(p(v),origin));
 return {degrees:deg,origin,axis:dir([0,1,0]),ray:dir([0,0,1]),transverse:dir([1,0,0]),anchorRadiusM:(ri+ro)/2,anchorYM:0,expectedVolumeM3:Math.PI*(ro*ro-ri*ri)*L*deg/360,radiusM:ro};
}
export function sectorMirrorSupports(node:SolidNode):FeaConstraint[]{
 const s=physicalSectorGeometry(node);if(!s)throw Error("Author a physical axisymmetric sector first.");
 const a=s.degrees*Math.PI/360;
 const anchors=[[s.anchorRadiusM,s.anchorYM]];
 if(node.type==="primitive"&&node.op.kind==="vessel_skirt_junction"){
  const g=node.op.geometry,{shellOuter,ringOuter}=vesselSkirtRadii(g),p=Math.PI/4,qr=Math.cos(p)/g.insideRadiusM,qz=Math.sin(p)/(g.insideRadiusM/2),n=Math.hypot(qr,qz);
  anchors.push([(g.insideRadiusM+shellOuter)/2,g.shellLengthM/2],[(g.insideRadiusM+ringOuter)/2,-g.junctionDepthM/2],
   [g.insideRadiusM*Math.cos(p)+g.headWallM/2*qr/n,-g.junctionDepthM-g.insideRadiusM/2*Math.sin(p)-g.headWallM/2*qz/n]);
 }
 return anchors.flatMap(([radius,y],j)=>[-1,1].map((sign,i)=>{
  const p=s.origin.map((v,k)=>v+y*s.axis[k]+radius*(Math.cos(a)*s.ray[k]+sign*Math.sin(a)*s.transverse[k])) as Vec3;
  const normal=s.ray.map((v,k)=>-Math.sin(a)*v+sign*Math.cos(a)*s.transverse[k]) as Vec3;
  return {id:j===0?(i===0?"sector_mirror_a":"sector_mirror_b"):`sector_mirror_${j}_${i}`,kind:"sliding" as const,normalOverride:normal,targets:[{nodeId:node.id,kind:"face" as const,entityId:981001+2*j+i,signature:`pt:${p.join(",")}|n:${normal.join(",")}|tol:0.000001`}]};
 }));
}
export function validatePhysicalSectorStudy(node:SolidNode|undefined,study:FeaStudySpec){
 if(!node)return;const s=physicalSectorGeometry(node);if(!s)return;
 if(study.targetNodeIds.length!==1||study.meshSettings.formulation!=="tet10"||study.meshSettings.elementOrder!==2)throw Error("Physical sector qualification requires a single physical 3D Solid Tet10 mesh.");
 if(study.analysisType==="modal"||study.analysisType==="buckling")throw Error("Sector cannot represent unrestricted cylinder modes or buckling; use full geometry.");
 if(study.loads.some(l=>l.kind==="force"||l.kind==="wrench"||l.kind==="gravity"&&Math.hypot(...crossVec3(l.accelerationMs2,s.axis))>1e-9||l.kind==="pressure"&&l.targets.some(t=>t.entityId===981001||t.entityId===981002)))throw Error("Physical sector requires axisymmetric loads and unloaded mirror planes.");
 const mirrors=sectorMirrorSupports(node);
 for(const c of mirrors)if(!study.constraints.some(x=>JSON.stringify(x)===JSON.stringify(c)))throw Error("Apply both explicit sector mirror supports before solving.");
 for(const c of study.constraints)if(!mirrors.some(x=>JSON.stringify(x)===JSON.stringify(c))&&(c.kind!=="sliding"||!c.normalOverride||Math.hypot(...crossVec3(normalizeVec3(c.normalOverride),s.axis))>1e-8))throw Error("Sector qualification permits only mirror planes and explicit axial sliding datums.");
}
export function sectorPlaneContains(points:readonly Vec3[],origin:Vec3,normal:Vec3){
 return points.length>=3&&points.every(p=>Math.abs(dotVec3(subVec3(p,origin),normal))<=1e-6);
}
export function validatePhysicalSectorMesh(node:SolidNode|undefined,study:FeaStudySpec,mesh:VolumeMeshPayload){
 if(!node)return;const s=physicalSectorGeometry(node);if(!s)return;
 if(mesh.elementType!=="tet10"||mesh.shellMeta?.isShellMesh)throw Error("Physical sector requires Tet10 solid mesh.");
 const p=mesh.nodeCoordsF64,C=mesh.elementConn,angle=s.degrees*Math.PI/360;
 const at=(i:number)=>Array.from(p.subarray(i*3,i*3+3)) as Vec3;
 let maxAngle=0,volume=0;
 for(let i=0;i<p.length/3;i++){
  const v=subVec3(at(i),s.origin),r=dotVec3(v,s.ray),u=dotVec3(v,s.transverse);
  if(Math.hypot(r,u)>1e-8)maxAngle=Math.max(maxAngle,Math.abs(Math.atan2(u,r)));
 }
 for(let j=0;j<C.length;j+=10){const a=at(C[j]),b=subVec3(at(C[j+1]),a),c=subVec3(at(C[j+2]),a),d=subVec3(at(C[j+3]),a);volume+=Math.abs(dotVec3(b,crossVec3(c,d)))/6;}
 if(Math.abs(maxAngle-angle)>1e-5||Math.abs(volume/s.expectedVolumeM3-1)>.02)throw Error("Physical sector mesh angle/volume differs from authored CAD sector (corner-volume checks).");
 const mirrorNormals=[-1,1].map(sign=>s.ray.map((v,k)=>-Math.sin(angle)*v+sign*Math.cos(angle)*s.transverse[k]) as Vec3);
 const supports=sectorMirrorSupports(node),mirrorNodes=[new Set<number>(),new Set<number>()];
 for(let i=0;i<supports.length;i++){
  const t=supports[i].targets[0],groups=mesh.physicalGroups.filter(g=>g.name==="face_"+t.entityId);
  if(groups.length!==1||groups[0].nodeIndices.length<3)throw Error("All actual distinct radial mirror regions must be mapped.");
  const side=i%2;
  for(const j of groups[0].nodeIndices){
   if(Math.abs(dotVec3(subVec3(at(j),s.origin),mirrorNormals[side]))>1e-6)throw Error("Physical sector mirror group is off its declared radial plane.");
   mirrorNodes[side].add(j);
  }
 }
 for(let i=0;i<p.length/3;i++)for(let side=0;side<2;side++)if(Math.abs(dotVec3(subVec3(at(i),s.origin),mirrorNormals[side]))<=1e-7&&!mirrorNodes[side].has(i))throw Error("Physical sector mirror supports do not cover the complete cut plane.");
 const isMirror=(g:VolumeMeshPayload["physicalGroups"][number])=>mirrorNormals.some(n=>sectorPlaneContains(Array.from(g.nodeIndices,at),s.origin,n));
 const targets=[...study.thermalSettings?.boundaries??[],...study.loads.filter(l=>l.kind!=="gravity"),...study.constraints.filter(c=>!c.id.startsWith("sector_mirror_"))].flatMap(b=>"targets" in b?b.targets:[]);
 for(const t of targets){
  const gs=mesh.physicalGroups.filter(g=>g.name==="face_"+t.entityId||g.name===t.nodeId+":face_"+t.entityId||g.tag===t.entityId||g.name===t.signature);
  if(gs.some(isMirror))throw Error("Physical sector mirror faces must remain adiabatic and free of other applied loads/restraints.");
 }
 // A compound J1 CAD must fragment into one conformal connected Tet10 mesh.
 if(node.type==="primitive"&&node.op.kind==="vessel_skirt_junction"){
  const parent=Int32Array.from({length:p.length/3},(_,i)=>i),find=(i:number):number=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i};
  for(let k=0;k<C.length;k+=10){const a=find(C[k]);for(let j=1;j<10;j++)parent[find(C[k+j])]=a;}
  if(new Set(Array.from({length:p.length/3},(_,i)=>find(i))).size!==1)throw Error("Vessel skirt ring/head/shell/skirt mesh is not conformally connected.");
 }
 return {degrees:s.degrees,expectedVolumeM3:s.expectedVolumeM3,meshCornerVolumeM3:volume,maxAngleDeg:maxAngle*180/Math.PI};
}