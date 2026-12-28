import {dotVec3,subVec3,type Vec3,type CurvedAttachmentMeshProfile} from "@g3d/core-contracts";
import type {GmshApi} from "./gmshRuntime";
function radial(v:Vec3,axis:Vec3):number{const h=dotVec3(v,axis);return Math.hypot(...v.map((x,i)=>x-h*axis[i]));}
export function classifyCurvedWall(p:CurvedAttachmentMeshProfile,points:readonly Vec3[]):"HOST"|"NECK"|null{
 const inner=p.equivalentFootprint,a=p.outerRadiusM-(inner?p.hostThicknessM:0),b=p.outerDepthM-(inner?p.hostThicknessM:0),tol=Math.max(1e-7,Math.min(p.hostThicknessM,p.attachmentThicknessM)*1e-3);
 const host=points.every(x=>{const v=subVec3(x,p.center),h=dotVec3(v,p.axis),r=radial(v,p.axis);return Math.abs(Math.hypot(r/a,h/b)-1)*Math.min(a,b)<=tol;});
 if(host)return "HOST";
 if(!p.solidAttachment&&!inner&&points.every(x=>Math.abs(radial(subVec3(x,p.attachmentOrigin),p.attachmentAxis)-p.attachmentRadiusM)<=tol))return "NECK";
 return null;
}
export function inCurvedFootprint(p:CurvedAttachmentMeshProfile,x:Vec3):boolean{
 const v=subVec3(x,p.attachmentOrigin);return radial(v,p.attachmentAxis)<=p.attachmentRadiusM&&dotVec3(subVec3(x,p.center),p.attachmentAxis)>0;
}
export function configureCurvedJunction(gmsh:GmshApi,p:CurvedAttachmentMeshProfile,shell:boolean,preset:string,max:number,custom?:number,collect?:number[]):number{
 const mult=preset==="fine"?.75:preset==="draft"?1.5:1;
 const local=custom??Math.min(p.attachmentRadiusM/5,Math.min(p.hostThicknessM,p.attachmentThicknessM)*(shell?2:1.4)*mult);
 const field=gmsh.model.mesh.field,tag=field.add("Ball");
 for(const [k,v] of Object.entries({XCenter:p.attachmentOrigin[0],YCenter:p.attachmentOrigin[1],ZCenter:p.attachmentOrigin[2],Radius:p.attachmentRadiusM*1.5,Thickness:p.attachmentRadiusM*2,VIn:Math.min(max,local),VOut:max}))field.setNumber(tag,k,v);
 if(collect)collect.push(tag);else field.setAsBackgroundMesh(tag);return local;
}
