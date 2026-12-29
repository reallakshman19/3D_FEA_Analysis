import {dotVec3,subVec3,type Vec3,type CylindricalNozzleMeshProfile} from "@g3d/core-contracts";
import type {GmshApi} from "./gmshRuntime";
function radial(v:Vec3,axis:Vec3):number{
 const along=dotVec3(v,axis);
 return Math.hypot(v[0]-along*axis[0],v[1]-along*axis[1],v[2]-along*axis[2]);
}
function transverseOrigin(p:CylindricalNozzleMeshProfile):Vec3{return [
 p.origin[0]+p.stationM*p.hostAxis[0],
 p.origin[1]+p.stationM*p.hostAxis[1],
 p.origin[2]+p.stationM*p.hostAxis[2]
];}
/** Detect actual B-Rep cylindrical exterior by its vertices, not face tags or
 * centroids on planar mesh chords. Refuse rather than silently using host T
 * if a retained face cannot be identified. */
export function classifyNozzleOuterSkin(profile:CylindricalNozzleMeshProfile, points:readonly Vec3[]):number{
 const o=transverseOrigin(profile),tol=Math.max(1e-7,Math.min(profile.hostThicknessM,profile.attachmentThicknessM)*1e-3);
 let host=0,attachment=0,pad=0,step=0;
 for(const point of points){
  if(Math.abs(radial(subVec3(point,profile.origin),profile.hostAxis)-profile.hostOuterRadiusM)<=tol)host++;
  if(Math.abs(radial(subVec3(point,o),profile.attachmentAxis)-profile.attachmentOuterRadiusM)<=tol)attachment++;
  if(profile.padThicknessM&&Math.abs(radial(subVec3(point,profile.origin),profile.hostAxis)-profile.hostOuterRadiusM-profile.padThicknessM)<=tol)pad++;
  if(profile.padFootprintRadiusM&&Math.abs(radial(subVec3(point,o),profile.attachmentAxis)-profile.padFootprintRadiusM)<=tol)step++;
 }
 // A continuous junction can have shared boundary points on both surfaces.
 // The overwhelmingly matching cylinder wins; ties are explicitly ambiguous.
 if(host>=points.length*.95&&host>Math.max(attachment,pad,step))return profile.hostThicknessM;
 if(attachment>=points.length*.95&&attachment>Math.max(host,pad,step))return profile.attachmentThicknessM;
 if(profile.padThicknessM&&pad>=points.length*.95&&pad>Math.max(host,attachment,step))return profile.hostThicknessM+profile.padThicknessM;
 // The physical sidewall is retained only as a provisional continuous
 // transition. Its stresses are explicitly not an equivalent stepped-shell
 // qualification; solid Tet10 must be consulted at that junction.
 if(profile.padThicknessM&&step>=points.length*.95&&step>Math.max(host,attachment,pad))return profile.hostThicknessM;
 throw Error("Nozzle shell thickness map cannot identify retained exterior cylinder.");
}
export function nozzleJunctionSize(profile:CylindricalNozzleMeshProfile, formulation:"shell_5dof"|"solid",preset:string):{center:Vec3;radius:number;transition:number;localSize:number}{
 const radius=profile.attachmentOuterRadiusM,wall=Math.min(profile.hostThicknessM,profile.attachmentThicknessM),o=transverseOrigin(profile),a=profile.attachmentAxis;
 // Local h targets the real minimum wall and footprint, with graded far field.
 const mult=preset==="fine"?.75:preset==="draft"?1.5:1;
 return {center:[o[0]+profile.hostOuterRadiusM*a[0],o[1]+profile.hostOuterRadiusM*a[1],o[2]+profile.hostOuterRadiusM*a[2]],radius:radius*1.5,transition:radius*2,localSize:Math.min(radius/5,wall*(formulation==="shell_5dof"?2:1.4)*mult)};
}
export function configureNozzleJunctionField(gmsh:GmshApi,profile:CylindricalNozzleMeshProfile,formulation:"shell_5dof"|"solid",preset:string,maxSize:number,overrideSizeM?:number,collect?:number[]):number{
 const f=gmsh.model.mesh.field,tags:number[]=[],sizes:number[]=[];
 for(const occurrence of [profile,...(profile.additionalProfiles??[])]){
  const p=nozzleJunctionSize(occurrence,formulation,preset);
  if(overrideSizeM!==undefined){if(!Number.isFinite(overrideSizeM)||overrideSizeM<=0||overrideSizeM>maxSize)throw Error("Custom junction size must be positive and not exceed the maximum mesh size.");p.localSize=overrideSizeM;}
  const tag=f.add("Ball");tags.push(tag);sizes.push(p.localSize);
  for(const [k,v] of Object.entries({XCenter:p.center[0],YCenter:p.center[1],ZCenter:p.center[2],Radius:p.radius,Thickness:p.transition,VIn:Math.min(maxSize,p.localSize),VOut:maxSize}))f.setNumber(tag,k,v);
 }
 if(collect){collect.push(...tags);}else if(tags.length>1){const min=f.add("Min");f.setNumbers(min,"FieldsList",tags);f.setAsBackgroundMesh(min);}else f.setAsBackgroundMesh(tags[0]);
 return Math.min(...sizes);
}
