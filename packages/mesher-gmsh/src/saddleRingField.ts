import {dotVec3,subVec3,type Vec3,type CylindricalNozzleMeshProfile} from "@g3d/core-contracts";
import type {GmshApi} from "./gmshRuntime";
function radial(v:Vec3,axis:Vec3){const q=dotVec3(v,axis);return Math.hypot(v[0]-q*axis[0],v[1]-q*axis[1],v[2]-q*axis[2]);}
function station(p:CylindricalNozzleMeshProfile):Vec3{return p.origin.map((v,i)=>v+p.stationM*p.hostAxis[i]) as Vec3;}
/** Only the exterior saddle on the positive branch side, not inner bore,
 * free-end circles, seams or unrelated curves. Independent of face IDs. */
export function isExteriorSaddleCurve(p:CylindricalNozzleMeshProfile,points:readonly Vec3[]){
 const o=station(p),tol=Math.max(1e-8,Math.min(p.hostThicknessM,p.attachmentThicknessM)*1e-3);
 return points.length>=5&&points.some(v=>dotVec3(subVec3(v,o),p.attachmentAxis)>tol)&&points.every(v=>{const q=subVec3(v,o);return dotVec3(q,p.attachmentAxis)>=-tol&&Math.abs(radial(q,p.hostAxis)-p.hostOuterRadiusM)<=tol&&Math.abs(radial(q,p.attachmentAxis)-p.attachmentOuterRadiusM)<=tol;});
}
export function configureSaddleRingField(gmsh:GmshApi,p:CylindricalNozzleMeshProfile,maxSize:number,localSize:number|undefined,fields:number[],solid=false):number{
 if(!p.exactBranchMidsurface||p.padThicknessM||p.additionalProfiles?.length||p.rigidFootprint||p.trunnionProjectionM||(p.attachmentOuterRadiusM>p.hostOuterRadiusM+1e-9||(Math.abs(p.attachmentOuterRadiusM-p.hostOuterRadiusM)<=1e-9&&Math.abs(p.attachmentThicknessM-p.hostThicknessM)>1e-9))||!localSize||localSize<=0||localSize>maxSize)throw Error("Saddle-ring refinement requires a single open branch smaller than its host or equal-OD/equal-wall, no pad, and a valid explicit size.");
 const flat=gmsh.model.getEntities(1).dimTags,curves:number[]=[];
 for(let i=0;i+1<flat.length;i+=2){const tag=flat[i+1],bounds=gmsh.model.getParametrizationBounds(1,tag),a=bounds.min[0],b=bounds.max[0];if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a)continue;
  const coord=gmsh.model.getValue(1,tag,Array.from({length:9},(_,j)=>a+(b-a)*j/8)).coord,points:Vec3[]=[];
  for(let k=0;k+2<coord.length;k+=3)points.push([coord[k],coord[k+1],coord[k+2]]);
  if(isExteriorSaddleCurve(p,points))curves.push(tag);
 }
 if(!curves.length)throw Error("Exact exterior saddle curves not found; disable saddle-ring refinement or verify geometry.");
 const f=gmsh.model.mesh.field,d=f.add("Distance"),t=f.add("Threshold");
 f.setNumbers(d,"CurvesList",curves);f.setNumber(d,"Sampling",Math.min(2048,Math.max(128,Math.ceil(6*Math.PI*p.attachmentOuterRadiusM/localSize))));
 const wall=Math.max(p.hostThicknessM,p.attachmentThicknessM),band=2.5*wall,transition=Math.max(6*wall,(solid?1:2)*maxSize);
 for(const [key,value] of Object.entries({InField:d,SizeMin:localSize,SizeMax:maxSize,DistMin:band,DistMax:band+transition}))f.setNumber(t,key,value);
 fields.push(t);return localSize;
}
