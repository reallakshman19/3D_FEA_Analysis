import {crossVec3,dotVec3,subVec3,type BranchCapGeometryAudit,type CylindricalNozzleMeshProfile,type PhysicalGroupSet,type Vec3} from "@g3d/core-contracts";
import type {ParsedFaceHint} from "./faceGeoMatch";
import {isExactOpenBranch} from "./exactBranchFaces";

// Degree-five positive rule on the reference triangle (weights sum to 1/2).
const Q:[[number,number,number],...Array<[number,number,number]>]=[[1/3,1/3,.1125],...[ [.059715871789770,.470142064105115,.066197076394253],[.797426985353087,.101286507323456,.062969590272414] ].flatMap(([a,b,w])=>[[a,b,w],[b,a,w],[b,b,w]] as [number,number,number][])];
export function physicalTriArea(p:readonly Vec3[]):number{
 if(p.length===3)return .5*Math.hypot(...crossVec3(subVec3(p[1],p[0]),subVec3(p[2],p[0])));
 if(p.length!==6)throw Error("Expected physical Tri3 or Tri6 surface.");
 let a=0;
 for(const [u,v,w] of Q){const l=1-u-v,du=[1-4*l,4*u-1,0,4*(l-u),4*v,-4*v],dv=[1-4*l,0,4*v-1,-4*u,4*u,4*(l-v)];
  const x=[0,1,2].map(k=>p.reduce((t,q,i)=>t+du[i]*q[k],0)) as Vec3,y=[0,1,2].map(k=>p.reduce((t,q,i)=>t+dv[i]*q[k],0)) as Vec3;
  a+=w*Math.hypot(...crossVec3(x,y));
 }return a;
}
/** This is a measured annular-cap screen only, not a complete CAD-volume or
 * stress convergence certificate. No source values are fitted to FE results. */
export function auditBranchCapGeometry(profile:CylindricalNozzleMeshProfile|undefined,hints:readonly ParsedFaceHint[],groups:readonly PhysicalGroupSet[],coords:Float64Array,before?:ReadonlyMap<number,Float64Array>):BranchCapGeometryAudit|undefined{
 if(!isExactOpenBranch(profile))return;
 const tip=hints.find(h=>h.attachmentTip&&h.normal&&!h.cylinder),center=tip?.attachmentTip,axis=profile.attachmentAxis,wall=profile.attachmentThicknessM,R=profile.attachmentOuterRadiusM,ri=R-wall;
 if(!tip||!center||!tip.normal||!center.every(Number.isFinite)||!axis.every(Number.isFinite)||Math.abs(Math.hypot(...axis)-1)>1e-8||Math.abs(dotVec3(axis,tip.normal))<.999999||!(R>wall&&wall>0))return;
 const base:BranchCapGeometryAudit={groupName:tip.cleanName,centerM:center,axis,wallM:wall,outerRadiusM:R,expectedAreaM2:Math.PI*(R*R-ri*ri),actualAreaM2:null,areaBeforeHealingM2:null,areaErrorPct:null,preHealingAreaErrorPct:null,maxRadiusErrorM:null,maxPlaneDeviationM:null,capBoundaryMaxMoveM:null,status:"not_verified",reason:"Physical cap group or its actual coordinates are missing."};
 const g=groups.find(v=>v.name===tip.cleanName),tri=g?.surfaceTris,stride=g?.nodesPerSurfaceTri;
 if(!g||g.dim!==2||!g.nodeIndices.length||!tri?.length||(stride!==3&&stride!==6)||tri.length%stride!==0)return base;
 const at=(i:number,old=false):Vec3=>Array.from(old&&before?.has(i)?before.get(i)!:coords.slice(3*i,3*i+3)) as Vec3;
 if([...g.nodeIndices,...tri].some(i=>i*3+2>=coords.length)||[...g.nodeIndices].some(i=>!at(i).every(Number.isFinite)))return base;
 let lo=Infinity,hi=-Infinity,plane=0,motion=0;
 for(const i of g.nodeIndices){const p=at(i),r=subVec3(p,center),along=dotVec3(r,axis),rad=Math.hypot(...r.map((v,k)=>v-along*axis[k]));lo=Math.min(lo,rad);hi=Math.max(hi,rad);plane=Math.max(plane,Math.abs(along));if(before)motion=Math.max(motion,Math.hypot(...subVec3(p,at(i,true))));}
 let area=0,area0=0;for(let j=0;j<tri.length;j+=stride){const ids=Array.from(tri.slice(j,j+stride));area+=physicalTriArea(ids.map(i=>at(i)));if(before)area0+=physicalTriArea(ids.map(i=>at(i,true)));}
 if(!Number.isFinite(area)||area<=0||before&&(!Number.isFinite(area0)||area0<=0))return base;
 const error=100*(area/base.expectedAreaM2-1),dr=Math.max(Math.abs(lo-ri),Math.abs(hi-R));
 const good=Math.abs(error)<=1&&dr<=.05*wall&&plane<=Math.max(1e-7,.001*wall);
 return {...base,actualAreaM2:area,areaBeforeHealingM2:before?area0:null,areaErrorPct:error,preHealingAreaErrorPct:before?100*(area0/base.expectedAreaM2-1):null,maxRadiusErrorM:dr,maxPlaneDeviationM:plane,capBoundaryMaxMoveM:before?motion:null,status:good?"within_tolerance":"geometry_drift",reason:good?"Cap screen passes 1% area, 5% wall-radius and plane tolerances; not a whole-solid qualification.":"Physical cap geometry differs from the source annulus. Positive element determinants alone do not establish geometry fidelity."};
}
