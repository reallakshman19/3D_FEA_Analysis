import {IDENTITY_TRANSFORM,type SolidNode,type PrimitiveOp,type Transform3D,type MetadataMap,type Vec3} from "@g3d/core-contracts";
import type {PvComponentSpec} from "./pvPipingTypes";

export function curvedShellError(s:PvComponentSpec):string|null{
 const a=s.innerDiameterM/2,t=s.wallThicknessM,b=s.hostShape==="ELLIPSOIDAL_HEAD"?s.headInsideDepthM??0:a;
 const r=s.nozzleOdM/2,theta=s.polarAngleDeg??0,az=s.attachmentAngleDeg??0,H=s.nozzleHeightM;
 if(![a,t,b,r,theta,az,H,s.nozzleWallM].every(Number.isFinite)||a<=0||b<=0||t<=0||r<=0||H<=0||r>a/3)return "Invalid curved host dimensions or attachment exceeds one-third of host radius.";
 if(theta<0||theta>=80)return "Attachment polar angle must be within the curved crown and clear of the equator.";
 if(s.hostShape==="ELLIPSOIDAL_HEAD"&&(!(s.headEquivalentRadiusM!>0)||r+a*Math.sin(theta*Math.PI/180)>=a*.9))return "Specify the equivalent head radius separately; attachment must remain in the crown.";
 if(s.attachmentKind==="lug")return "Curved shell rectangular lug is not yet qualified; use round nozzle or trunnion.";
 const hollow=s.attachmentKind!=="trunnion"||s.trunnionConstruction==="HOLLOW";
 if(hollow&&(!(s.nozzleWallM>0)||s.nozzleWallM>=r))return "Hollow attachment needs a positive wall less than its radius.";
 if((s.padOdM??0)>0||s.repadThicknessM>0)return "Curved host reinforcing pad is not yet qualified.";
 if(s.hostShape==="SPHERE"&&((s.sphereSupportCutDepthM??0)<0||(s.sphereSupportCutDepthM??0)>a))return "Sphere support cap cut depth must be between zero and host radius.";
 return null;
}
export function curvedAttachmentFrame(s:PvComponentSpec){
 const a=s.innerDiameterM/2,t=s.wallThicknessM,b=s.hostShape==="ELLIPSOIDAL_HEAD"?s.headInsideDepthM!:a;
 const theta=(s.polarAngleDeg??0)*Math.PI/180,az=(s.attachmentAngleDeg??0)*Math.PI/180;
 const radial:Vec3=[Math.cos(az),0,Math.sin(az)];
 const normal0=[Math.sin(theta)/a,Math.cos(theta)/b],nl=Math.hypot(...normal0),nr=normal0[0]/nl,ny=normal0[1]/nl;
 const n:Vec3=[nr*radial[0],ny,nr*radial[2]];
 const inner:Vec3=[a*Math.sin(theta)*radial[0],b*Math.cos(theta),a*Math.sin(theta)*radial[2]];
 const outer:Vec3=[(a+t)*Math.sin(theta)*radial[0],(b+t)*Math.cos(theta),(a+t)*Math.sin(theta)*radial[2]];
 const tip=outer.map((v,i)=>v+s.nozzleHeightM*n[i]) as Vec3;
 return {inner,outer,tip,normal:n,meridional: [ny*radial[0],-nr,ny*radial[2]] as Vec3,circumferential:[-radial[2],0,radial[0]] as Vec3};
}
export function buildCurvedShellNodes(s:PvComponentSpec,baseId:string,materialId:string,transform:Transform3D,meta:MetadataMap):{rootNodeId:string;nodes:SolidNode[]}{
 const invalid=curvedShellError(s);if(invalid)throw Error(invalid);
 const a=s.innerDiameterM/2,t=s.wallThicknessM,b=s.hostShape==="ELLIPSOIDAL_HEAD"?s.headInsideDepthM!:a;
 const full=s.hostShape==="SPHERE",nodes:SolidNode[]=[];
 const primitive=(suffix:string,name:string,op:PrimitiveOp,pose:Transform3D=IDENTITY_TRANSFORM):string=>{const id=baseId+suffix;nodes.push({id,name,type:"primitive",visible:true,transform:pose,materialId,op,modifiers:[]});return id;};
 const boolean=(suffix:string,name:string,booleanOp:"union"|"subtract"|"intersect",operandIds:string[],pose:Transform3D=IDENTITY_TRANSFORM,metadata?:MetadataMap):string=>{const id=baseId+suffix;nodes.push({id,name,type:"boolean",visible:true,transform:pose,materialId,booleanOp,operandIds,modifiers:[],metadata});return id;};
 const hostOp=(r:number,d:number):PrimitiveOp=>full?{kind:"sphere",radius:r,widthSegments:48,heightSegments:32}:{kind:"axisymmetric_cap",equatorialRadiusM:r,depthM:d};
 const hostOuter=primitive("_curved_out","Curved host exterior",hostOp(a+t,b+t)),hostInner=primitive("_curved_in","Curved host bore",hostOp(a,b));
 const f=curvedAttachmentFrame(s),n=f.normal,axis:Vec3=[n[2],0,-n[0]],q=Math.sqrt(2*(1+n[1])),rotation:[number,number,number,number]=[axis[0]/q,0,axis[2]/q,q/2];
 const from=f.inner.map((v,i)=>v-2*t*n[i]) as Vec3;
 const height=Math.hypot(...f.tip.map((v,i)=>v-from[i]));
 const center=f.tip.map((v,i)=>(v+from[i])/2) as Vec3;
 const op=(r:number,len:number):PrimitiveOp=>({kind:"cylinder",radiusTop:r,radiusBottom:r,height:len,segments:36});
 const attachment=primitive("_curved_att","Attachment exterior",op(s.nozzleOdM/2,height),{...IDENTITY_TRANSFORM,position:center,rotation});
 let attached=attachment;
 const dummy=s.attachmentKind==="trunnion",hollow=!dummy||s.trunnionConstruction==="HOLLOW";
 let nozzleCut:string|undefined;
 if(hollow){const bore=primitive("_curved_bore","Attachment bore",op(s.nozzleOdM/2-s.nozzleWallM,height+.04),{...IDENTITY_TRANSFORM,position:center,rotation});if(dummy)attached=boolean("_curved_tube","Hollow dummy trunnion","subtract",[attachment,bore]);else nozzleCut=bore;}
 const joined=boolean("_curved_join","Curved host and attachment","union",[hostOuter,attached]);
 const cuts=[joined,hostInner,...(nozzleCut?[nozzleCut]:[])];
 if(full&&(s.sphereSupportCutDepthM??0)>0){const depth=s.sphereSupportCutDepthM!,radius=a+t,cut=primitive("_support_cap_cut","Explicit remote support opening",{kind:"box",size:[4*radius,4*radius,4*radius],centered:true},{...IDENTITY_TRANSFORM,position:[0,-radius+depth-2*radius,0]});cuts.push(cut);}
 boolean("",""+s.name,"subtract",cuts,transform,meta);
 return {rootNodeId:baseId,nodes};
}
