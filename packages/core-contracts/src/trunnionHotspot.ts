import {crossVec3,type Vec3} from "./math3d";
import type {ShoeLoads} from "./shoeLoads";
import type {ShoePressure} from "./shoePressure";
import type {ShoeBaseMotion} from "./shoeSpec";
export type TrunnionSourceLoad="FA"|"ML"|"MC";
/** One source load at one toe place, or real loads acting together and read at all four. */
export type TrunnionHotspotLoad=TrunnionSourceLoad|"COMBINED";
export type TrunnionToePlace="A"|"B"|"C"|"D";
export const TRUNNION_BORE_FACE=900006,TRUNNION_PRESSURE_ID="trunnion_bore_pressure",TRUNNION_LOADS_ID="trunnion_loads";
/** `loads`, `wallM` (the reduced pipe wall) and `pressure` belong to COMBINED, where `magnitude` is the resultant force. */
export interface TrunnionHotspotSettings {geometryKey:string;actionKey:string;load:TrunnionHotspotLoad;magnitude:number;elasticModulusPa:number;poissonsRatio:number;loads?:ShoeLoads;wallM?:number;pressure?:ShoePressure}
export interface RunPipe{origin:Vec3;axis:Vec3;up:Vec3;transverse:Vec3;innerRadiusM:number;hostThicknessM:number;lengthM:number}
/** The run pipe of a trunnion profile in the terms that the bore, end pull and movement helpers take. */
export const trunnionPipe=(p:{origin:Vec3;hostAxis:Vec3;attachmentAxis:Vec3;stationM:number;hostOuterRadiusM:number;hostThicknessM:number}):RunPipe=>({origin:p.origin,axis:p.hostAxis,up:p.attachmentAxis,transverse:crossVec3(p.hostAxis,p.attachmentAxis),innerRadiusM:p.hostOuterRadiusM-p.hostThicknessM,hostThicknessM:p.hostThicknessM,lengthM:2*p.stationM});
export interface HotspotSample {pointM:Vec3;distanceM:number;stressMpa:number;surfaceGapM:number;recoveryMethod?:"tet10-smooth-fit"|"tet10-element-gradient"|"tet10-nodal-recovery"|"shell-nodal-recovery"|"shell-element-centroid";actualPointM?:Vec3;supportFaces?:number;supportM?:number}
export interface TrunnionHotspotResult {key:string;method:"centred-shell"|"physical-solid";load:TrunnionHotspotLoad;rows:{location:string;direction:string;samples:(HotspotSample|null)[];hotSpotMpa:number|null;rawSamples?:({stressMpa:number;supportM:number}|null)[];rawHotSpotMpa?:number|null}[];notes?:string[];/** Movement of the rigid trunnion end, for COMBINED. */tip?:ShoeBaseMotion;/** Mean pull in the wall at the pipe ends, solved with pressure. */endPullN?:number}
const PLACE:Record<TrunnionSourceLoad,TrunnionToePlace>={ML:"A",FA:"C",MC:"D"};
export const hotspotStation=(load:TrunnionSourceLoad,skin:"u"|"l",f:number,rm:number,t:number,ro:number,rt:number,pad:number,solid:boolean)=>toeStation(PLACE[load],skin,f,rm,t,ro,rt,pad,solid);
/** Reading point beyond the toe, relative to the trunnion axis. A and B lie along the pipe at -x and +x,
 * C and D around it at +z and -z; the direction is always across the toe. */
export function toeStation(place:TrunnionToePlace,skin:"u"|"l",f:number,rm:number,t:number,ro:number,rt:number,pad:number,solid:boolean){
 const Tp=t+pad,Rs=rm+t/2+pad,r=solid?(skin==="u"?Rs:rm-t/2):rm;
 const offset=(solid?0:ro-rt)+f*Tp;
 const along=place==="A"||place==="B",s=along?0:(place==="C"?1:-1)*((solid?Rs:rm)*Math.asin((solid?ro:rt)/(solid?Rs:rm))+offset)/(solid?Rs:rm);
 const x=along?(place==="A"?-1:1)*((solid?ro:rt)+offset):0;
 return {local:[x,r*Math.cos(s),r*Math.sin(s)] as Vec3,direction:(along?[1,0,0]:[0,-Math.sin(s),Math.cos(s)]) as Vec3,radius:r,location:place+skin};
}
/** Angle around the pipe of the pad edge beside the trunnion. The pad extension is measured along the pad's outer surface. */
export const padEdgeAngle=(trunnionRadiusM:number,padWidthM:number,padOuterRadiusM:number)=>Math.asin(trunnionRadiusM/padOuterRadiusM)+padWidthM/padOuterRadiusM;
