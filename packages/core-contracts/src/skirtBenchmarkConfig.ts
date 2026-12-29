import type {Vec3} from "./math3d";
export type SkirtCase="T2-K1"|"T2-K2.7"|"T3"|"T4-150"|"T4-500"|"J1";
export interface SkirtBenchmarkSettings {
 caseId:SkirtCase; geometryKey:string; formulation:"shell_5dof"|"tet10"; actionKey:string;
 origin:Vec3;axis:Vec3;ray:Vec3;innerM:number;outerM:number;lengthM:number;k:number;finM?:number;decayM?:number;sectorDegrees?:number;
 materialKey:string;
}