import {addVec3,crossVec3,scaleVec3,type Vec3} from "./math3d";
import {SHOE_PRESSURE_ID,SHOE_PRESSURE_SUPPORT_IDS} from "./shoePressure";
/** Loads on the rigid shoe base, N and N·m, acting at the plates' line centroid.
 * W pushes toward the pipe. A positive ML or MC tilts the shoe the same way as a
 * positive WL or WC does, so it adds to force × height. MT is right-handed about
 * the axis pointing away from the pipe. `heightM` is where the forces act, measured
 * from the pipe surface; off the base it becomes an extra moment on the base. */
export interface ShoeLoads{W:number;WL:number;WC:number;ML:number;MC:number;MT:number;heightM:number}
export type ShoeLoadCase="toward"|"along"|"across"|"ML"|"MC"|"MT";
const CASES:Array<[ShoeLoadCase,"W"|"WL"|"WC"|"ML"|"MC"|"MT"]>=[["toward","W"],["along","WL"],["across","WC"],["ML","ML"],["MC","MC"],["MT","MT"]];
export const SHOE_FORCE_ID="shoe_source_force",SHOE_MOMENT_ID="shoe_source_moment",SHOE_SUPPORT_IDS=["shoe_end_clamps","shoe_base_rigid"];
const clean=(v:number)=>Math.abs(v)<1e-9?0:v;
/** `noneAllowed` is for pressure alone. */
export function parseShoeLoads(v:Partial<ShoeLoads>,shoeHeightM:number,noneAllowed=false,part="shoe"):ShoeLoads{
 const l:ShoeLoads={W:0,WL:0,WC:0,ML:0,MC:0,MT:0,heightM:shoeHeightM,...v};
 if(!Object.values(l).every(x=>typeof x==="number"&&Number.isFinite(x)))throw Error(`Enter a number for every ${part} load; use 0 where there is none.`);
 if(!(l.heightM>0))throw Error("The height where the force acts must be above the pipe surface.");
 if(!noneAllowed&&!CASES.some(([,k])=>l[k]!==0))throw Error(`Enter at least one ${part} force or moment.`);
 return l;
}
/** What the rigid base receives: the moments include any offset between the force and the base. */
export function shoeBaseLoads(l:ShoeLoads,shoeHeightM:number):Omit<ShoeLoads,"heightM">{
 const lift=l.heightM-shoeHeightM;return {W:l.W,WL:l.WL,WC:l.WC,ML:clean(l.ML+l.WL*lift),MC:clean(l.MC+l.WC*lift),MT:l.MT};
}
/** Moments at the pipe surface, as used by the hand check. */
export const shoePipeMoments=(l:ShoeLoads)=>({ML:clean(l.ML+l.WL*l.heightM),MC:clean(l.MC+l.WC*l.heightM),MT:l.MT});
/** The one force or moment that acts, or null for a combination. */
export function shoeSingleCase(base:Omit<ShoeLoads,"heightM">):{direction:ShoeLoadCase;value:number}|null{
 const on=CASES.filter(([,k])=>base[k]!==0);return on.length===1?{direction:on[0][0],value:base[on[0][1]]}:null;
}
/** World force and moment from the shoe's own axes. */
export function shoeLoadVectors(b:Omit<ShoeLoads,"heightM">,axis:Vec3,up:Vec3,across:Vec3):{force:Vec3;moment:Vec3}{
 const sum=(...v:Vec3[])=>v.reduce(addVec3).map(x=>x===0?0:x) as Vec3;
 return {force:sum(scaleVec3(up,-b.W),scaleVec3(axis,b.WL),scaleVec3(across,b.WC)),moment:sum(scaleVec3(crossVec3(up,axis),b.ML),scaleVec3(crossVec3(up,across),b.MC),scaleVec3(up,b.MT))};
}
/** True while the study still holds exactly what the shoe panel applied. */
export function shoeSetupIntact(study:{shoeStudy?:{direction:string;loads?:ShoeLoads;pressure?:unknown};loads:ReadonlyArray<{id:string}>;constraints:ReadonlyArray<{id:string}>},shoeHeightM:number):boolean{
 const s=study.shoeStudy;if(!s)return false;
 const b=s.loads?shoeBaseLoads(s.loads,shoeHeightM):null,force=!b||[b.W,b.WL,b.WC].some(v=>v!==0),moment=Boolean(b)&&[b!.ML,b!.MC,b!.MT].some(v=>v!==0);
 const same=(a:ReadonlyArray<{id:string}>,ids:string[])=>a.length===ids.length&&ids.every(id=>a.some(x=>x.id===id));
 return same(study.loads,[...(force?[SHOE_FORCE_ID]:[]),...(moment?[SHOE_MOMENT_ID]:[]),...(s.pressure?[SHOE_PRESSURE_ID]:[])])&&same(study.constraints,s.pressure?SHOE_PRESSURE_SUPPORT_IDS:SHOE_SUPPORT_IDS);
}
/** Identity of a solved shoe case; a later change to any load or support makes the result old. */
export const shoeResultKey=(study:{shoeStudy?:unknown;loads:unknown;constraints:unknown})=>JSON.stringify([study.shoeStudy,study.loads,study.constraints]);
