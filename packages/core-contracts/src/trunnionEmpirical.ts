import {kelloggLineStress} from "./shoeEmpirical";
/** Empirical pipe/trunnion and circular fillet-ring checks; mm, N, N·mm, MPa.
 * Source Kellogg 3810 and thin elastic weld-ring equations. Not FE or code approval. */
export interface TrunnionLoads{FA:number;FL:number;FC:number;ML:number;MC:number;MT:number}
export interface TrunnionWeldLimits{normal:number;shear:number;equivalent:number}
export interface TrunnionHandInput{
 pipeOD:number;pipeWall:number;corrosion:number;millTolerancePct:number;
 trunnionOD:number;trunnionWall:number;arm:number;pad?:{extension:number;thickness:number;millTolerancePct:number};
 loads:TrunnionLoads;pressure:number;pipeAllowable:number;memberAllowable:number;thermal:boolean;capAllowable:boolean;
 weld?:{leg:number;limits:TrunnionWeldLimits};
}
const numbers=(...a:number[])=>a.every(Number.isFinite);
export function trunnionSectionHand(D:number,wall:number){
 if(!numbers(D,wall)||!(D>0)||wall<0||wall>=D/2)throw Error("Trunnion wall must be zero (solid) or positive and less than OD/2.");
 const d=wall===0?0:D-2*wall,I=Math.PI*(D**4-d**4)/64,A=Math.PI*(D**2-d**2)/4;return {D,d,A,I,Z:2*I/D};
}
export function trunnionMemberHand(D:number,wall:number,arm:number,loads:TrunnionLoads){
 if(!numbers(arm,...Object.values(loads))||arm<0)throw Error("Invalid member loads or arm.");
 const section=trunnionSectionHand(D,wall),ML=loads.ML+loads.FL*arm,MC=loads.MC+loads.FC*arm,bending=Math.hypot(ML,MC)/section.Z,axial=Math.abs(loads.FA)/section.A;
 return {...section,ML,MC,MT:loads.MT,bending,axial,S:bending+axial};
}
export function trunnionRoundLines(r:number,ML:number,MC:number,FA:number){
 if(!numbers(r,ML,MC,FA)||!(r>0))throw Error("Invalid round load-line radius or force.");
 return {fA:Math.abs(FA)/(2*Math.PI*r),fL:Math.abs(ML)/(Math.PI*r*r),fC:Math.abs(MC)/(Math.PI*r*r)};
}
export function trunnionWeldRingHand(D:number,leg:number){
 if(!numbers(D,leg)||!(D>0&&leg>0))throw Error("Provide positive weld diameter and leg.");
 const a=leg/Math.SQRT2,r=D/2,I=Math.PI*a*r**3,Z=I/r,A=2*Math.PI*r*a,J=2*I;return {a,r,A,I,Z,J};
}
export function trunnionWeldLoadRing(D:number,leg:number,arm:number,lim:TrunnionWeldLimits){
 if(!numbers(arm,lim.normal,lim.shear,lim.equivalent)||!(arm>0&&lim.normal>0&&lim.shear>0&&lim.equivalent>0))throw Error("Provide positive lever arm and all three typed weld stress limits.");
 const r=trunnionWeldRingHand(D,leg),bending=lim.normal*r.Z/arm,shear=lim.shear*r.A,combined=lim.equivalent/Math.hypot(arm/r.Z,Math.sqrt(3)/r.A),least=Math.min(bending,shear,combined),sigmaB=least*arm/r.Z,tau=least/r.A,sigmaEq=Math.hypot(sigmaB,Math.sqrt(3)*tau);
 return {...r,bending,shear,combined,least,sigmaB,tau,sigmaEq,governs:least===bending?"BENDING":least===shear?"SHEAR":"COMBINED"};
}
export function calculateTrunnionHand(i:TrunnionHandInput){
 if(!numbers(i.pipeOD,i.pipeWall,i.corrosion,i.millTolerancePct,i.trunnionOD,i.trunnionWall,i.arm,i.pressure,i.pipeAllowable,i.memberAllowable,...Object.values(i.loads))||!(i.pipeOD>2*i.pipeWall&&i.pipeWall>0&&i.trunnionOD>0&&i.trunnionOD<=i.pipeOD&&i.pipeAllowable>0&&i.memberAllowable>0)||i.corrosion<0||i.millTolerancePct<0||i.millTolerancePct>=100||i.arm<0||i.pressure<0)throw Error("Complete explicit valid geometry, loads, pipe and member allowables.");
 if(i.pad&&(!numbers(i.pad.extension,i.pad.thickness,i.pad.millTolerancePct)||!(i.pad.extension>0&&i.pad.thickness>0)||i.pad.millTolerancePct<0||i.pad.millTolerancePct>=100))throw Error("Invalid developed pad extension or thickness.");
 const wall=i.pipeWall*(1-i.millTolerancePct/100)-i.corrosion;if(!(wall>0))throw Error("Effective pipe wall is not positive.");
 const m={ML:i.loads.ML+i.loads.FL*i.arm,MC:i.loads.MC+i.loads.FC*i.arm,MT:i.loads.MT,FA:i.loads.FA},section=trunnionSectionHand(i.trunnionOD,i.trunnionWall),M=Math.hypot(m.ML,m.MC),bending=M/section.Z,axial=Math.abs(m.FA)/section.A;
 const R=i.pipeOD/2,r=i.trunnionOD/2,padT=i.pad?i.pad.thickness*(1-i.pad.millTolerancePct/100):0,allowable=i.capAllowable?Math.min(i.pipeAllowable,30000*.006894757):i.pipeAllowable;
 const place=(radius:number,t:number)=>{const line=trunnionRoundLines(radius,m.ML,m.MC,m.FA);const s=kelloggLineStress(line,R,t,wall,i.pressure,i.thermal);return {...line,...s,ratio:Math.max(s.SL,s.SC)/allowable};};
 const weld=i.weld?(()=>{const lim=i.weld!.limits;if(!numbers(lim.normal,lim.shear,lim.equivalent)||!(lim.normal>0&&lim.shear>0&&lim.equivalent>0))throw Error("Type all requested weld limits.");const ring=trunnionWeldRingHand(i.trunnionOD,i.weld!.leg),normal=M/ring.Z+Math.abs(m.FA)/ring.A,shear=Math.hypot(i.loads.FL,i.loads.FC)/ring.A+Math.abs(m.MT)*ring.r/ring.J,equivalent=Math.hypot(normal,Math.sqrt(3)*shear);return {...ring,normal,shear,equivalent,ratio:Math.max(normal/lim.normal,shear/lim.shear,equivalent/lim.equivalent)};})():undefined;
 return {wall,allowable,moments:m,member:{...section,bending,axial,S:bending+axial,ratio:(bending+axial)/i.memberAllowable},weldLine:place(r,wall+padT),padEdge:i.pad?place(r+i.pad.extension,wall):undefined,weld,notes:["Kellogg round line-load method and member bending/axial do not include torsion or direct shear. Weld-ring check includes typed force/moment components.","Pad thickness added at weld; pressure acts on pipe wall alone. For attachment OD / carrier OD > 0.5, line-load screening is less certain; use matched FE, not code acceptance."]};
}
