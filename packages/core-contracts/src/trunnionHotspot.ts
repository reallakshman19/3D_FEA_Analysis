import type {Vec3} from "./math3d";
export type TrunnionHotspotLoad="FA"|"ML"|"MC";
export interface TrunnionHotspotSettings {geometryKey:string;actionKey:string;load:TrunnionHotspotLoad;magnitude:number;elasticModulusPa:number;poissonsRatio:number}
export interface HotspotSample {pointM:Vec3;distanceM:number;stressMpa:number;surfaceGapM:number;recoveryMethod?:"tet10-smooth-fit"|"tet10-element-gradient"|"tet10-nodal-recovery"|"shell-nodal-recovery"|"shell-element-centroid";actualPointM?:Vec3;supportFaces?:number;supportM?:number}
export interface TrunnionHotspotResult {key:string;method:"centred-shell"|"physical-solid";load:TrunnionHotspotLoad;rows:{location:string;direction:string;samples:(HotspotSample|null)[];hotSpotMpa:number|null;rawSamples?:({stressMpa:number;supportM:number}|null)[];rawHotSpotMpa?:number|null}[];notes?:string[]}
export function hotspotStation(load:TrunnionHotspotLoad,skin:"u"|"l",f:number,rm:number,t:number,ro:number,rt:number,pad:number,solid:boolean){
 const Tp=t+pad,Rs=rm+t/2+pad,r=solid?(skin==="u"?Rs:rm-t/2):rm;
 const offset=(solid?0:ro-rt)+f*Tp;
 const s=load==="ML"?0:(load==="FA"?1:-1)*((solid?Rs:rm)*Math.asin((solid?ro:rt)/(solid?Rs:rm))+offset)/(solid?Rs:rm);
 const x=load==="ML"?-(solid?ro:rt)-offset:0;
 return {local:[x,r*Math.cos(s),r*Math.sin(s)] as Vec3,direction:(load==="ML"?[1,0,0]:[0,-Math.sin(s),Math.cos(s)]) as Vec3,radius:r,location:(load==="ML"?"A":load==="FA"?"C":"D")+skin};
}
