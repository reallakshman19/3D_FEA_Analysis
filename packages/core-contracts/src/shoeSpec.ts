import type {Vec3} from "./math3d";
import {parseShoeParts} from "./shoeParts";
import type {ShoeLoadCase,ShoeLoads} from "./shoeLoads";
import type {ShoeDimensions} from "./shoeTypes";
import type {ShoePressure} from "./shoePressure";
export interface ShoeMeshProfile{dimensions:ShoeDimensions;innerRadiusM:number;hostThicknessM:number;lengthM:number;origin:Vec3;axis:Vec3;up:Vec3;transverse:Vec3}
export function parseShoe(value:unknown):ShoeDimensions{
 if(typeof value!=="string")throw Error("Shoe dimensions absent");const x=JSON.parse(value) as ShoeDimensions;
 for(const k of ["webLengthM","webThicknessM","gussetSpanM","gussetThicknessM","gussetSpacingM","heightM","padLengthM","padArcWidthM","padThicknessM","weldLegM"] as const)if(!Number.isFinite(x[k])||x[k]<0)throw Error("Invalid shoe "+k);
 if(x.arrangement!==undefined&&!["A","B","E","I","J","PARTS"].includes(x.arrangement))throw Error("Unknown shoe arrangement");
 parseShoeParts(x);
 return x;
}
export function defaultShoe():ShoeDimensions{return {webLengthM:.3,webThicknessM:.01,gussetSpanM:.12,gussetThicknessM:.01,gussetSpacingM:.3,heightM:.2,padLengthM:.4,padArcWidthM:.3,padThicknessM:.00927,weldLegM:.006};}

export interface ShoeWeldStation{id:string;plateIndex:number;edge:"side"|"end";component:"axial"|"hoop";sign:-1|1;toeXM:number;toeArcM:number}
export function parseShoeWeldStationPlan(value:unknown):ShoeWeldStation[]{
 const rows=Array.isArray(value)?value:(value&&typeof value==="object"?(value as {stations?:unknown}).stations:undefined);
 if(!Array.isArray(rows)||!rows.length||rows.length>1000)throw Error("Expected 1–1000 source station coordinates.");
 const ids=new Set<string>();return rows.map((a:unknown)=>{
  if(!a||typeof a!=="object")throw Error("Invalid source station.");
  const r=a as ShoeWeldStation;if(typeof r.id!=="string"||!r.id||ids.has(r.id)||!Number.isInteger(r.plateIndex)||r.plateIndex<0||!["side","end"].includes(r.edge)||!["axial","hoop"].includes(r.component)||![-1,1].includes(r.sign)||!Number.isFinite(r.toeXM)||!Number.isFinite(r.toeArcM))throw Error("Invalid or duplicate source station.");
  ids.add(r.id);return {id:r.id,plateIndex:r.plateIndex,edge:r.edge,component:r.component,sign:r.sign,toeXM:r.toeXM,toeArcM:r.toeArcM};
 });
}
/** `direction` names a single force or moment, or "combined". `forceN` is that force
 * with its sign, or the size of the resultant; `unitDirection` is where movement is measured.
 * `wallM` is a pipe wall thinner than the drawn one, taken off the bore for the FE model only. */
export interface ShoeStudySettings{geometryKey:string;direction:ShoeLoadCase|"combined";forceN:number;unitDirection:Vec3;loads?:ShoeLoads;stationPlan?:ShoeWeldStation[];wallM?:number;pressure?:ShoePressure}
/** Rigid motion of the shoe base at the load point, in the loads' own directions.
 * A rotation is null where the base is a single line and cannot show it. */
export interface ShoeBaseMotion{towardUm:number;alongUm:number;acrossUm:number;tiltAlongUrad:number|null;tiltAcrossUrad:number|null;twistUrad:number|null}
export interface ShoeBenchmarkRow{label:string;unit:string;value:number;reference:number;differencePct:number;meshChangePct:number}
export interface ShoeStudyResult{movementUm:number;/** Mean solved element edge at the shoe welds, solid mesh only. */weldElementM?:number;key:string;method:string;/** Turn about the applied moment, when there is one. */rotationUrad?:number;base?:ShoeBaseMotion;/** Loads or supports differ from what the shoe panel applied. */setupChanged?:boolean;benchmark?:{id:string;rows:ShoeBenchmarkRow[]};/** Mean pull in the wall at the pipe ends, solved with pressure. */endPullN?:number;hotSpots?:Array<{id:string;face:string;station?:ShoeWeldStation;localHotSpotMpa?:number|null;sectionLocalMpa?:number|null;samples:Array<{distanceM:number;stressMpa:number;localStressMpa?:number;beamStressMpa?:number;pointM?:Vec3;surfaceGapM?:number}|null>;hotSpotMpa:number|null}>}

/** Physical outer-pad gusset toe, W source quarter-model station. No weld bead
 * is modelled; the weld leg only offsets the extrapolation datum. */
export function shoePhysicalGussetStation(p:ShoeMeshProfile,f:number){
 const d=p.dimensions,t=p.hostThicknessM,ro=p.innerRadiusM+t,r=ro+d.padThicknessM,T=t+d.padThicknessM,x=p.lengthM/2+d.gussetSpacingM/2;
 if(!(f>0&&r>0&&d.padThicknessM>0&&d.gussetSpanM/2<r&&d.gussetSpacingM/2<d.padLengthM/2))return null;
 const theta=Math.asin(d.gussetSpanM/(2*r))+(d.weldLegM+f*T)/r;
 if(theta>=d.padArcWidthM/(2*ro))return null;
 return {radius:r,distanceM:f*T,point:p.origin.map((o,k)=>o+x*p.axis[k]+r*(Math.cos(theta)*p.up[k]+Math.sin(theta)*p.transverse[k])) as Vec3,direction:p.up.map((v,k)=>-Math.sin(theta)*v+Math.cos(theta)*p.transverse[k]) as Vec3};
}