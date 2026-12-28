import {dotVec3,subVec3,type Vec3,type CylindricalNozzleMeshProfile} from "@g3d/core-contracts";
import {sourceCylinderDeviation,cylinderRadius,type WettedCylinder} from "./wettedCylinder";
function cylinders(p:CylindricalNozzleMeshProfile):[WettedCylinder,WettedCylinder]{
 const o=p.origin.map((v,i)=>v+p.stationM*p.hostAxis[i]) as Vec3;
 return [
 {axis:p.hostAxis,origin:p.origin,innerRadiusM:p.hostOuterRadiusM-p.hostThicknessM,midRadiiM:[p.hostOuterRadiusM-p.hostThicknessM/2]},
 {axis:p.attachmentAxis,origin:o,innerRadiusM:p.attachmentOuterRadiusM-p.attachmentThicknessM,midRadiiM:[p.attachmentOuterRadiusM-p.attachmentThicknessM/2]}
 ];
}
/** Use the continuous bore-side skin. The actual outer pad step is a solid
 * sidewall, not an independent thin shell, so do not offset that sidewall. */
export function padBoreFace(p:CylindricalNozzleMeshProfile,points:readonly Vec3[]):"host"|"neck"|null{
 const [host,neck]=cylinders(p),tol=Math.max(1e-7,Math.min(p.hostThicknessM,p.attachmentThicknessM)*1e-3);
 if(sourceCylinderDeviation(points,host,host.innerRadiusM)<=tol)return "host";
 if(sourceCylinderDeviation(points,neck,neck.innerRadiusM)<=tol)return "neck";
 return null;
}
export function padBoreThickness(p:CylindricalNozzleMeshProfile,kind:"host"|"neck",centroid:Vec3):number{
 if(kind==="neck")return p.attachmentThicknessM;
 const [,neck]=cylinders(p);
 const within=dotVec3(subVec3(centroid,neck.origin),neck.axis)>0&&cylinderRadius(centroid,neck)<=(p.padFootprintRadiusM??0);
 return p.hostThicknessM+(within?(p.padThicknessM??0):0);
}
