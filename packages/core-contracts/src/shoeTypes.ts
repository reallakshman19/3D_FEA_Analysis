/** "groove" is a full-penetration weld and "partial" a partial-penetration one. */
export type ShoeWeldType="fillet"|"one-side"|"groove"|"partial";
/** Cross-section details beyond the leg. Absent values have defaults, see `shoeWeldSection`.
 * `plateLegM` is the leg on the first part of the joint; absent = the same as the other leg.
 * `faceM` is how far the face bulges or is hollow, `depthM` the bevel depth per side. */
export interface ShoeWeldProfile{plateLegM?:number;face?:"convex"|"concave";faceM?:number;gapM?:number;penetrationM?:number;bevelDeg?:number;sides?:1|2;depthM?:number;rootFaceM?:number}
/** Per-joint overrides, keyed by joint id. Absent = continuous fillet all round with
 * the shoe's weld leg. `beads` = fillets are part of the CAD solid. `allowablePa` is
 * the user's own limit for the stress on the weld throat. */
export interface ShoeWelds{off?:string[];legM?:Record<string,number>;type?:Record<string,ShoeWeldType>;lengthM?:Record<string,number>;beads?:boolean;profile?:Record<string,ShoeWeldProfile>;allowablePa?:number}
export type ShoeArrangement="A"|"B"|"E"|"I"|"J";
export interface ShoePlatePlan {id:string;kind:"web"|"gusset";xM:number;zM:number;lengthM:number;thicknessM:number}
/** `arrangement` absent = padded type E; a letter = unpadded benchmark layout;
 * "PARTS" = the authored `plates` and `pad`. Older builds reject "PARTS" rather
 * than misreading it. `welds` present = weld lines are drawn. */
export interface ShoeDimensions{webLengthM:number;webThicknessM:number;gussetSpanM:number;gussetThicknessM:number;gussetSpacingM:number;heightM:number;padLengthM:number;padArcWidthM:number;padThicknessM:number;weldLegM:number;arrangement?:ShoeArrangement|"PARTS";plates?:ShoePlatePlan[];pad?:boolean;welds?:ShoeWelds}
