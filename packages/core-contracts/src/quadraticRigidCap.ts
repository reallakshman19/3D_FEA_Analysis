import type {Vec3} from "./math3d";
/** Generalized rigid cap motions in a declared physical frame. Rotation is
 * represented by a length-scaled proxy displacement q=Lref*theta; load
 * conjugate is moment/Lref, so work and units remain consistent. */
export type RigidCapAction="FA"|"ML"|"MC"|"MT"|"WL"|"WC";
export interface CapKinematics {
 referenceM:Vec3;lengthScaleM:number;translationActive:number[];rotationActive:number[];
 forceN:Vec3;momentNm:Vec3;symmetry:"even"|"odd";fullToDomain:number;
}
/** Source [x, across, up] -> UI [x, up, across] is a reflection.
 * Axial vector moments transform by determinant -1 as well as axis swap. */
export function trunnionHalfAction(action:"FA"|"ML"|"MC"|"MT",referenceM:Vec3):CapKinematics{
 const even=action==="FA"||action==="ML";
 return {referenceM,lengthScaleM:1,translationActive:even?[0,1]:[2],rotationActive:even?[2]:[0,1],
  forceN:action==="FA"?[0,1000,0]:[0,0,0],
  momentNm:action==="ML"?[0,0,-1000]:action==="MC"?[-1000,0,0]:action==="MT"?[0,-1000,0]:[0,0,0],
  symmetry:even?"even":"odd",fullToDomain:2};
}
/** Three displacement-column coefficient rows for t + theta cross lever arm. */
export function capPhysicalRows(p:Vec3,k:CapKinematics):number[][]{
 if(!(k.lengthScaleM>0)||!Number.isFinite(k.lengthScaleM))throw Error("Invalid rigid motion scale.");
 const [x,y,z]=p.map((v,i)=>(v-k.referenceM[i])/k.lengthScaleM);
 return [[1,0,0,0,z,-y],[0,1,0,-z,0,x],[0,0,1,y,-x,0]];
}
export function generalizedCapLoads(k:CapKinematics):number[]{
 return [...k.forceN,...k.momentNm.map(m=>m/k.lengthScaleM)].map((f,i)=>{
  const active=i<3?k.translationActive.includes(i):k.rotationActive.includes(i-3);
  if(!active&&f!==0)throw Error("Generalized action violates fixture symmetry.");
  return f/k.fullToDomain;
 });
}
/** Exact source thin-wall beam subtraction with exact tube inertia in the
 * nondimensional multiplier. Output remains source-defined k, not code SIF. */
export function physicalTrunnionFlexibilityK(r:{outerM:number;innerM:number;lengthM:number;attachmentOuterM:number;attachmentWallM:number;projectionM:number},E:number,nu:number,action:"ML"|"MC"|"MT",rotation:Vec3){
 const ro=r.attachmentOuterM,tw=r.attachmentWallM,ri=ro-tw,rt=ro-tw/2,T=r.outerM-r.innerM,Rm=(r.outerM+r.innerM)/2,G=E/(2*(1+nu)),Ip=Math.PI*Rm**3*T,Itb=Math.PI*rt**3*tw,ItEpri=Math.PI/4*(ro**4-ri**4),M=1000,H=r.projectionM,L=r.lengthM;
 const rot=-(action==="ML"?rotation[2]:action==="MC"?rotation[0]:rotation[1]);
 const beam=action==="ML"?M*H/(E*Itb)+M*L/(16*E*Ip):action==="MC"?M*H/(E*Itb)+M*L/(8*G*Ip):M*H/(2*G*Itb)+M*L/(16*E*Ip);
 if(![rot,beam,ItEpri,E].every(Number.isFinite)||E<=0||ItEpri<=0)throw Error("Invalid flexibility witness.");
 return {rotationRad:rot,beamRotationRad:beam,k:(rot-beam)*E*ItEpri/(M*2*ro)};
}
