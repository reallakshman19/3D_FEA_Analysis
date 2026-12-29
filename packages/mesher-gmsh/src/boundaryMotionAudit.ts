import type {BoundaryFaceMotion,BoundaryGeometryMotionAudit,Vec3} from "@g3d/core-contracts";
import type {BearingStudy,CylindricalNozzleMeshProfile} from "@g3d/core-contracts";
/** Check every external surface, not merely the loaded annulus; retain
 * the original point and incident edge so a local region is traceable. */
export function auditBoundaryMotion(coords:Float64Array,before:ReadonlyMap<number,Float64Array>,faces:ReadonlyMap<number,readonly number[]>,profile?:CylindricalNozzleMeshProfile,bearing?:BearingStudy):BoundaryGeometryMotionAudit{
 const at=(i:number):Vec3=>Array.from(coords.slice(i*3,i*3+3)) as Vec3;
 const rows:BoundaryFaceMotion[]=[];
 for(const [surfaceTag,conn] of faces){
  const ids=new Set<number>();for(let j=0;j<conn.length;j+=6)for(let k=3;k<6;k++)ids.add(conn[j+k]);
  let max=0,moved=0,worst:number|null=null;
  for(const i of ids){const original=before.get(i);if(!original||original.length!==3)continue;const p=at(i);const d=Math.hypot(...p.map((v,k)=>v-original[k]));if(d>1e-10)moved++;if(d>max){max=d;worst=i;}}
  let edge=Infinity;
  if(worst!==null)for(let j=0;j<conn.length;j+=6){const t=conn.slice(j,j+6);if(!t.includes(worst))continue;const corners=t.slice(0,3).map(at);let h=0;for(let a=0;a<3;a++)for(let b=a+1;b<3;b++)h=Math.max(h,Math.hypot(...corners[a].map((v,k)=>v-corners[b][k])));if(h>0)edge=Math.min(edge,h);}
  rows.push({surfaceTag,nodeCount:ids.size,movedNodes:moved,maxMoveM:max,worstNode:worst,worstPointBeforeM:worst===null?null:Array.from(before.get(worst)!) as Vec3,worstPointAfterM:worst===null?null:at(worst),incidentEdgeM:Number.isFinite(edge)?edge:null});
 }
 rows.sort((a,b)=>b.maxMoveM-a.maxMoveM||a.surfaceTag-b.surfaceTag);
 const wall=profile?Math.min(profile.hostThicknessM,profile.attachmentThicknessM):bearing?bearing.outerM-bearing.innerM:NaN;
 const referenceWallM=Number.isFinite(wall)&&wall>0?wall:null,thresholdM=referenceWallM===null?null:.05*referenceWallM;
 const complete=rows.length>0&&[...faces.values()].every(c=>c.length>0&&c.length%6===0&&c.every((i,k)=>k%6<3||before.has(i)));
 const radius=profile?Math.min(profile.hostOuterRadiusM,profile.attachmentOuterRadiusM):bearing?.outerM??NaN; return {referenceWallM,referenceMinRadiusM:Number.isFinite(radius)&&radius>0?radius:null,thresholdM,status:!complete||thresholdM===null?"not_verified":rows[0].maxMoveM>thresholdM?"geometry_drift":"within_motion_screen",faces:rows};
}
