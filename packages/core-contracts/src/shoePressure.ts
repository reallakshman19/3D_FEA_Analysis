export const SHOE_PRESSURE_ID="shoe_bore_pressure",SHOE_BORE_FACE=950004;
/** With pressure, the pipe ends may swell: they are held along and around the pipe, not outward. */
export const SHOE_PRESSURE_SUPPORT_IDS=["shoe_end_guides","shoe_end_start","shoe_end_far","shoe_base_rigid"];
/** Pressure in the bore. `stretchM` is how far the pipe ends are moved apart so that the
 * wall carries the end thrust of a closed pipe; 0 when anchors take the thrust. It
 * depends on the material, which is kept to notice a later change. */
export interface ShoePressure{pressurePa:number;endThrust:boolean;stretchM:number;youngsModulusPa:number;poissonsRatio:number}
export interface ShoeDesign{pressurePa:number;corrosionM:number;millTolerancePct:number|undefined;/** Pipe wall left after mill tolerance and corrosion. */wallM:number;nominalM:number}
/** Pipe wall left for strength: nominal less mill under-tolerance, less corrosion. */
export const reducedWall=(nominal:number,millTolerancePct:number,corrosion:number)=>nominal*(1-millTolerancePct/100)-corrosion;
/** Design data stored with the shoe. Corrosion is taken off the bore, so the outside stays. */
export function shoeDesign(metadata:Readonly<Record<string,unknown>>|undefined):ShoeDesign{
 const n=(v:unknown)=>typeof v==="number"&&Number.isFinite(v)?v:undefined,m=metadata??{};
 const nominalM=n(m.pvWtM)??0,corrosionM=n(m.pvCaM)??0,millTolerancePct=n(m.pvMillTolPct);
 return {pressurePa:n(m.pvDesignPressurePa)??0,corrosionM,millTolerancePct,nominalM,wallM:reducedWall(nominalM,millTolerancePct??0,corrosionM)};
}
/** End thrust of a closed pipe, N. */
export const shoeEndThrust=(pressurePa:number,innerRadiusM:number)=>pressurePa*Math.PI*innerRadiusM**2;
/** Stretch between the pipe ends at which a plain pipe of this wall carries the closed-end
 * thrust: (1-2ν)/E times its end stress, exact for any wall. A shoe stiffens its part of the
 * pipe, so the wall then pulls a little harder than the thrust: 1 to 5% in five CalculiX solid
 * models, up to 9% in shells. The app measures the pull of each solve and shows it. */
export function shoeEndStretch(innerRadiusM:number,wallM:number,lengthM:number,pressurePa:number,youngsModulusPa:number,poissonsRatio:number):number{
 const area=Math.PI*((innerRadiusM+wallM)**2-innerRadiusM**2);
 return shoeEndThrust(pressurePa,innerRadiusM)/area*(1-2*poissonsRatio)/youngsModulusPa*lengthM;
}
