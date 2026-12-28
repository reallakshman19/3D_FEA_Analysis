import type {Vec3} from "./math3d";
export interface ShoeDimensions{webLengthM:number;webThicknessM:number;gussetSpanM:number;gussetThicknessM:number;gussetSpacingM:number;heightM:number;padLengthM:number;padArcWidthM:number;padThicknessM:number;weldLegM:number}
export interface ShoeMeshProfile{dimensions:ShoeDimensions;innerRadiusM:number;hostThicknessM:number;lengthM:number;origin:Vec3;axis:Vec3;up:Vec3;transverse:Vec3}
export function parseShoe(value:unknown):ShoeDimensions{
 if(typeof value!=="string")throw Error("Shoe dimensions absent");const x=JSON.parse(value) as ShoeDimensions;
 for(const k of ["webLengthM","webThicknessM","gussetSpanM","gussetThicknessM","gussetSpacingM","heightM","padLengthM","padArcWidthM","padThicknessM","weldLegM"] as const)if(!Number.isFinite(x[k])||x[k]<0)throw Error("Invalid shoe "+k);
 return x;
}
export function defaultShoe():ShoeDimensions{return {webLengthM:.3,webThicknessM:.01,gussetSpanM:.12,gussetThicknessM:.01,gussetSpacingM:.3,heightM:.2,padLengthM:.4,padArcWidthM:.3,padThicknessM:.00927,weldLegM:.006};}

export interface ShoeStudySettings{geometryKey:string;direction:"toward"|"along"|"across";forceN:number;unitDirection:Vec3}
export interface ShoeStudyResult{movementUm:number;key:string;method:string;hotSpots?:Array<{id:string;face:string;samples:Array<{distanceM:number;stressMpa:number;pointM?:Vec3;surfaceGapM?:number}|null>;hotSpotMpa:number|null}>}

/** Physical outer-pad gusset toe, W source quarter-model station. No weld bead
 * is modelled; the weld leg only offsets the extrapolation datum. */
export function shoePhysicalGussetStation(p:ShoeMeshProfile,f:number){
 const d=p.dimensions,t=p.hostThicknessM,ro=p.innerRadiusM+t,r=ro+d.padThicknessM,T=t+d.padThicknessM,x=p.lengthM/2+d.gussetSpacingM/2;
 if(!(f>0&&r>0&&d.padThicknessM>0&&d.gussetSpanM/2<r&&d.gussetSpacingM/2<d.padLengthM/2))return null;
 const theta=Math.asin(d.gussetSpanM/(2*r))+(d.weldLegM+f*T)/r;
 if(theta>=d.padArcWidthM/(2*ro))return null;
 return {radius:r,distanceM:f*T,point:p.origin.map((o,k)=>o+x*p.axis[k]+r*(Math.cos(theta)*p.up[k]+Math.sin(theta)*p.transverse[k])) as Vec3,direction:p.up.map((v,k)=>-Math.sin(theta)*v+Math.cos(theta)*p.transverse[k]) as Vec3};
}