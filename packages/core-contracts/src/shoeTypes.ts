export interface ShoeWelds{off?:string[];legM?:Record<string,number>}
export type ShoeArrangement="A"|"B"|"E"|"I"|"J";
export interface ShoePlatePlan {id:string;kind:"web"|"gusset";xM:number;zM:number;lengthM:number;thicknessM:number}
/** `arrangement` absent = padded type E; a letter = unpadded benchmark layout;
 * "PARTS" = the authored `plates` and `pad`. Older builds reject "PARTS" rather
 * than misreading it. `welds` present = weld lines are drawn. */
export interface ShoeDimensions{webLengthM:number;webThicknessM:number;gussetSpanM:number;gussetThicknessM:number;gussetSpacingM:number;heightM:number;padLengthM:number;padArcWidthM:number;padThicknessM:number;weldLegM:number;arrangement?:ShoeArrangement|"PARTS";plates?:ShoePlatePlan[];pad?:boolean;welds?:ShoeWelds}
