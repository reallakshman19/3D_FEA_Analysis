import {composeTransformMat4,transformPointMat4,normalizeVec3,subVec3,type SolidNode,type CurvedAttachmentMeshProfile} from "@g3d/core-contracts";
import {readPvSpecFromNode} from "../ui/pvPipingBuilder";
import {curvedAttachmentFrame,curvedShellError} from "../ui/pvCurvedShellBuilder";
export function curvedMeshProfile(node:SolidNode|undefined,equivalent:boolean):CurvedAttachmentMeshProfile|undefined{
 if(!node)return;const s=readPvSpecFromNode(node);
 if(!s||!s.hostShape||s.hostShape==="CYLINDER"||curvedShellError(s)||node.transform.scale.some(x=>Math.abs(x-1)>1e-10))return;
 const a=s.innerDiameterM/2,t=s.wallThicknessM,b=s.hostShape==="ELLIPSOIDAL_HEAD"?s.headInsideDepthM!:a;
 const f=curvedAttachmentFrame(s),mat=composeTransformMat4(node.transform),center=transformPointMat4(mat,[0,0,0]);
 const vector=(x:[number,number,number])=>normalizeVec3(subVec3(transformPointMat4(mat,x),center));
 const solid=s.attachmentKind==="trunnion"&&s.trunnionConstruction!=="HOLLOW";
 return {center,axis:vector([0,1,0]),outerRadiusM:a+t,outerDepthM:b+t,hostThicknessM:t,attachmentRadiusM:s.nozzleOdM/2,attachmentThicknessM:solid?t:s.nozzleWallM,attachmentOrigin:transformPointMat4(mat,f.outer),attachmentAxis:vector(f.normal),tipCenter:transformPointMat4(mat,f.tip),solidAttachment:solid,equivalentFootprint:solid&&equivalent};
}
