import {dotVec3,subVec3,validateMeshZone,type MeshRefinementZone,type Vec3} from "@g3d/core-contracts";
type Span={lo:number;hi:number;h:number};
export interface ProjectedZones{axial:Span[];arc:Span[];minimum:number}
/** Conservative axis-wise projection for conforming structured shell grids.
 * This intentionally may refine a stripe beyond the zone to preserve shared
 * nodes; the post-mesh audit still uses the actual 3D zone. */
export function projectCylinderZones(zones:readonly MeshRefinementZone[],origin:Vec3,axis:Vec3,up:Vec3,side:Vec3,R:number,L:number,includeRemote=false):ProjectedZones{
 const axial:Span[]=[],arc:Span[]=[];let minimum=Infinity;const seam=Math.PI*R;
 for(const z of zones){if(!z.enabled)continue;validateMeshZone(z);
  const v=subVec3(z.centerM,origin),x=dotVec3(v,axis),u=dotVec3(v,up),w=dotVec3(v,side),rho=Math.hypot(u,w),r=(z.shape==="sphere"?z.radiusM:Math.hypot(...z.halfSizeM))+z.transitionM;
  if(!includeRemote&&Math.abs(rho-R)>r)continue;
  const dx=(z.shape==="sphere"?z.radiusM:z.halfSizeM.reduce((a,w,k)=>a+w*Math.abs(axis[k]),0))+z.transitionM;
  const lo=Math.max(0,x-dx),hi=Math.min(L,x+dx);if(lo>=hi)continue;
  axial.push({lo,hi,h:z.targetSizeM});minimum=Math.min(minimum,z.targetSizeM);
  if(rho<=r){arc.push({lo:-seam,hi:seam,h:z.targetSizeM});continue;}
  const c=R*Math.atan2(w,u),d=R*Math.asin(Math.min(1,r/rho));
  for(const c0 of [c-2*seam,c,c+2*seam]){const l=Math.max(-seam,c0-d),h=Math.min(seam,c0+d);if(l<h)arc.push({lo:l,hi:h,h:z.targetSizeM});}
 }
 return{axial,arc,minimum};
}
export function addSpanKeys(keys:number[],spans:Span[]):number[]{
 const lo=Math.min(...keys),hi=Math.max(...keys);return [...new Set([...keys,...spans.flatMap(s=>[Math.max(lo,s.lo),Math.min(hi,s.hi)]).filter(x=>x>lo&&x<hi)].map(v=>Number(v.toFixed(12))))].sort((a,b)=>a-b);
}
export function spanSize(spans:Span[],x:number,h:number){return spans.reduce((v,s)=>x>=s.lo&&x<=s.hi?Math.min(v,s.h):v,h);}
