import {crossVec3,dotVec3,subVec3,type Vec3,type CylindricalNozzleMeshProfile} from "@g3d/core-contracts";
import {sourceCylinderDeviation,type WettedCylinder} from "./wettedCylinder";
export function isHostBore(p:CylindricalNozzleMeshProfile,points:readonly Vec3[]):boolean{
 const c:WettedCylinder={axis:p.hostAxis,origin:p.origin,innerRadiusM:p.hostOuterRadiusM-p.hostThicknessM,midRadiiM:[]};
 return sourceCylinderDeviation(points,c,c.innerRadiusM)<=Math.max(1e-7,p.hostThicknessM*1e-3);
}
/** Source LAFEA footprint coordinates: axial distance and circumferential
 * arc at host midsurface, not a rectangular world-space bounding box. */
export function inRigidFootprint(p:CylindricalNozzleMeshProfile,x:Vec3):boolean{
 const r=p.rigidFootprint;if(!r)return false;
 const v=subVec3(x,p.origin),ax=dotVec3(v,p.hostAxis)-p.stationM;
 const tangent=crossVec3(p.hostAxis,p.attachmentAxis);
 const circum=(p.hostOuterRadiusM-p.hostThicknessM/2)*Math.atan2(dotVec3(v,tangent),dotVec3(v,p.attachmentAxis));
 return r.kind==="rectangle"?Math.abs(ax)<=r.halfAlongM&&Math.abs(circum)<=r.halfAroundM:(ax/r.halfAlongM)**2+(circum/r.halfAroundM)**2<=1;
}
export function footprintCentroid(coords:Float64Array,tris:readonly number[]):{areaM2:number;centroid:Vec3}{
 let area=0,centroid:Vec3=[0,0,0];
 for(let i=0;i<tris.length;i+=3){
  const p=[tris[i],tris[i+1],tris[i+2]].map(n=>[coords[3*n],coords[3*n+1],coords[3*n+2]] as Vec3);
  const a=Math.hypot(...crossVec3(subVec3(p[1],p[0]),subVec3(p[2],p[0])))/2;
  area+=a;for(let k=0;k<3;k++)centroid[k]+=a*(p[0][k]+p[1][k]+p[2][k])/3;
 }
 if(!(area>0))throw Error("No nondegenerate footprint triangles; refine the mesh.");
 centroid=centroid.map(x=>x/area) as Vec3;return {areaM2:area,centroid};
}
