import {crossVec3,composeTransformMat4,transformPointMat4,subVec3,IDENTITY_TRANSFORM,type Vec3,type FeaStudySpec,type ShellWrcLoadSet,type TopoEntityRef,type Transform3D} from "@g3d/core-contracts";
import {curvedAttachmentFrame,curvedShellError} from "./pvCurvedShellBuilder";
import type {PvComponentSpec} from "./pvPipingTypes";
/** Explicit physical comparison convention: V1 along meridian, V2 around;
 * M1 about circumferential axis, M2 about minus meridian, MT about normal.
 * A spherical empirical case has no physical boundary-condition witness.
 */
export function buildCurvedFaceActions(nodeId:string,spec:PvComponentSpec,w:ShellWrcLoadSet,transform:Transform3D=IDENTITY_TRANSFORM):Pick<FeaStudySpec,"constraints"|"loads">{
 const invalid=curvedShellError(spec);if(invalid)throw Error(invalid);
 if(transform.scale.some(s=>Math.abs(s-1)>1e-10))throw Error("Apply explicit geometry dimensions; scaled shell not qualified.");
 const a=spec.innerDiameterM/2,t=spec.wallThicknessM,ro=a+t,full=spec.hostShape==="SPHERE";
 const cut=spec.sphereSupportCutDepthM??0;
 if(full&&!(cut>t))throw Error("Closed sphere lacks a planar support rim. Specify an explicit remote cut depth greater than the wall, or apply reviewed supports manually.");
 const y=full?-ro+cut:0,riAt=full?Math.sqrt(Math.max(0,a*a-y*y)):a,roAt=full?Math.sqrt(Math.max(0,ro*ro-y*y)):ro;
 const f=curvedAttachmentFrame(spec),mat=composeTransformMat4(transform);
 const v=(p:Vec3)=>subVec3(transformPointMat4(mat,p),transformPointMat4(mat,[0,0,0]));
 const face=(entityId:number,p:Vec3,n:Vec3):TopoEntityRef=>({nodeId,kind:"face",entityId,signature:`pt:${transformPointMat4(mat,p).join(",")}|n:${v(n).join(",")}|tol:${Math.max(.001,Math.min(t,spec.nozzleWallM)*.25)}`});
 const fixed=face(910001,[(riAt+roAt)/2,y,0],[0,-1,0]);
 const hollow=spec.attachmentKind!=="trunnion"||spec.trunnionConstruction==="HOLLOW";
 const tipPoint=f.tip.map((p,i)=>p+(hollow?(spec.nozzleOdM/2-spec.nozzleWallM/2)*f.meridional[i]:0)) as Vec3;
 const tip=face(910003,tipPoint,f.normal);tip.signature=(tip.signature??"")+"|attachmentTip:"+transformPointMat4(mat,f.tip).join(",");
 const F=f.normal.map((n,i)=>-w.P*n+w.Vl*f.meridional[i]+w.Vc*f.circumferential[i]) as Vec3;
 const M=f.normal.map((n,i)=>w.Mt*n+w.Mc*f.circumferential[i]-w.Ml*f.meridional[i]) as Vec3;
 const mid=f.outer.map((x,i)=>(x+f.inner[i])/2) as Vec3,lever=subVec3(f.tip,mid),delta=crossVec3(lever,F);
 return {constraints:[{id:"curved_proxy_support_rim",kind:"fixed",targets:[fixed]}],loads:[{id:"curved_proxy_wrench",kind:"wrench",targets:[tip],forceN:v(F),momentNm:v(subVec3(M,delta))}]};
}
