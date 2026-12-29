import type {Vec3} from "./math3d";
export interface RadialThermalSettings{geometryKey:string;origin:Vec3;axis:Vec3;innerM:number;outerM:number;lengthM:number;conductivityWmK:number;insideC:number;outsideC:number;layers:number}
export interface RadialThermalSummary{method:"RADIAL_LAYER_FE"|"TET10";midC:number;heatW:number;referenceMidC:number;referenceHeatW:number;sourceUnitExplanation:string;key:string}
export function radialThermalReference(s:RadialThermalSettings){
 const log=Math.log(s.outerM/s.innerM),mid=(s.innerM+s.outerM)/2;
 return {referenceMidC:s.insideC+(s.outsideC-s.insideC)*Math.log(mid/s.innerM)/log,referenceHeatW:2*Math.PI*s.conductivityWmK*s.lengthM*(s.insideC-s.outsideC)/log};
}
