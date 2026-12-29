import type {BranchSkinKind} from "./branchMidsurface";
import {dotVec3,subVec3,type CylindricalNozzleMeshProfile,type Vec3} from "@g3d/core-contracts";
import {cylinderRadius,sourceCylinderDeviation,type WettedCylinder} from "./wettedCylinder";
import type {ParsedFaceHint} from "./faceGeoMatch";

type Kind="hostOuter"|"hostInner"|"neckOuter"|"neckInner"|"rim";
export interface BranchFaceWitness {tag:number;points:readonly Vec3[];normals:readonly Vec3[]}
export const isExactOpenBranch=(p:CylindricalNozzleMeshProfile|undefined):p is CylindricalNozzleMeshProfile=>Boolean(p?.exactBranchMidsurface&&!p.padThicknessM&&!p.additionalProfiles?.length&&!p.rigidFootprint&&!p.trunnionProjectionM);

/** Physical BRep surfaces for a source-bound open tee. A thick neck end is
 * an annular rim, regardless of its width relative to the thinner host. */
export function classifyExactBranchFaces(p:CylindricalNozzleMeshProfile,faces:readonly BranchFaceWitness[],targets:readonly ParsedFaceHint[]):Map<number,Kind>{
 if(!isExactOpenBranch(p))throw Error("Exact open branch face classification requires one unpadded open attachment.");
 const o=p.origin.map((x,i)=>x+p.stationM*p.hostAxis[i]) as Vec3;
 const host:WettedCylinder={origin:p.origin,axis:p.hostAxis,innerRadiusM:p.hostOuterRadiusM-p.hostThicknessM,midRadiiM:[]};
 const neck:WettedCylinder={origin:o,axis:p.attachmentAxis,innerRadiusM:p.attachmentOuterRadiusM-p.attachmentThicknessM,midRadiiM:[]};
 if(![...o,...p.origin,...p.hostAxis,...p.attachmentAxis,host.innerRadiusM,neck.innerRadiusM,p.hostThicknessM,p.attachmentThicknessM].every(Number.isFinite)||Math.abs(Math.hypot(...host.axis)-1)>1e-8||Math.abs(Math.hypot(...neck.axis)-1)>1e-8||Math.abs(dotVec3(host.axis,neck.axis))>1e-8||host.innerRadiusM<=0||neck.innerRadiusM<=0||p.hostThicknessM<=0||p.attachmentThicknessM<=0)throw Error("Invalid exact branch geometric profile.");
 const tol=Math.max(1e-7,Math.min(p.hostThicknessM,p.attachmentThicknessM)*1e-3);
 const cylinders:[Kind,WettedCylinder,number][]=[["hostOuter",host,p.hostOuterRadiusM],["hostInner",host,host.innerRadiusM],["neckOuter",neck,p.attachmentOuterRadiusM],["neckInner",neck,neck.innerRadiusM]];
 const ends=targets.flatMap(h=>{
  if(!h.point||!h.normal||h.cylinder||h.toleranceM===undefined)return [];
  const ha=dotVec3(h.normal,host.axis),na=dotVec3(h.normal,neck.axis),c=Math.abs(ha)>.999999?host:na>.999999?neck:undefined;
  if(!c)return [];
  const side=c===host?(ha<0?"start":"end"):"tip",outer=c===host?p.hostOuterRadiusM:p.attachmentOuterRadiusM;
  const axial=dotVec3(subVec3(h.point,o),c.axis),r=cylinderRadius(h.point,c);
  if((side==="start"&&axial>=-tol)||(side!=="start"&&axial<=tol)||r<c.innerRadiusM-tol||r>outer+tol)return [];
  if(h.attachmentTip&&(side!=="tip"||Math.abs(dotVec3(subVec3(h.attachmentTip,h.point),h.normal))>tol||cylinderRadius(h.attachmentTip,neck)>tol))return [];
  return [{side,point:h.point,normal:h.normal,c,outer}];
 });
 if(ends.length!==3||new Set(ends.map(x=>x.side)).size!==3)throw Error("Exact branch requires the three distinct physical annular end targets.");
 const out=new Map<number,Kind>(),seen=new Set<string>();
 for(const f of faces){
  if(out.has(f.tag)||f.points.length<3||!f.normals.length||f.points.some(v=>!v.every(Number.isFinite))||f.normals.some(n=>!n.every(Number.isFinite)))throw Error("Invalid exact branch face witness.");
  const hits=cylinders.filter(([,c,r])=>{
   if(sourceCylinderDeviation(f.points,c,r)>tol)return false;
   let lo=Infinity,hi=-Infinity;for(const v of f.points){const z=dotVec3(subVec3(v,c.origin),c.axis);lo=Math.min(lo,z);hi=Math.max(hi,z);}return hi-lo>tol;
  });
  if(hits.length===1){out.set(f.tag,hits[0][0]);continue;}
  if(hits.length>1)throw Error(`Ambiguous exact branch cylinder face ${f.tag}.`);
  const rims=ends.filter(e=>{
   if(!f.points.every(q=>Math.abs(dotVec3(subVec3(q,e.point),e.normal))<=tol)||!f.normals.every(n=>Math.abs(dotVec3(n,e.normal))>=.95))return false;
   let lo=Infinity,hi=-Infinity;for(const v of f.points){const rad=cylinderRadius(v,e.c);lo=Math.min(lo,rad);hi=Math.max(hi,rad);}
   return Math.abs(lo-e.c.innerRadiusM)<=tol&&Math.abs(hi-e.outer)<=tol;
  });
  if(rims.length!==1)throw Error(`Unclassified or ambiguous exact branch physical face ${f.tag}; verify actual wall/end geometry.`);
  out.set(f.tag,"rim");seen.add(rims[0].side);
 }
 if(seen.size!==3||cylinders.some(([k])=>![...out.values()].includes(k)))throw Error("Exact branch is missing a cylinder skin or physical end rim.");
 return out;
}

/** Bind exact CAD face topology and distinguish the shared saddle by node identity. */
export function assignExactBranchFaceTopology(
 profile:CylindricalNozzleMeshProfile|undefined,
 faces:ReadonlyMap<number,{nodeTags:ReadonlySet<number>;normals:readonly Vec3[]}>,
 positions:ReadonlyMap<number,Vec3>,targets:readonly ParsedFaceHint[],
 outerFaces:Set<number>,rimFaces:Set<number>,innerToOuter:Map<number,number[]>
):Map<number,BranchSkinKind>{
 const skin=new Map<number,BranchSkinKind>();
 if(!isExactOpenBranch(profile))return skin;
 const kinds=classifyExactBranchFaces(profile,[...faces].map(([tag,f])=>({tag,points:[...f.nodeTags].map(t=>positions.get(t)!),normals:f.normals})),targets);
 outerFaces.clear();rimFaces.clear();innerToOuter.clear();
 for(const [tag,k] of kinds){
  if(k==="rim")rimFaces.add(tag);
  else if(k==="hostOuter"||k==="neckOuter"){
   outerFaces.add(tag);
   const kind:BranchSkinKind=k==="hostOuter"?"host":"neck";
   for(const node of faces.get(tag)!.nodeTags){const prev=skin.get(node);skin.set(node,prev&&prev!==kind?"shared":kind);}
  }else innerToOuter.set(tag,[...kinds].filter(([,v])=>v===(k==="hostInner"?"hostOuter":"neckOuter")).map(([t])=>t));
 }
 return skin;
}
