import {shoePad,shoePlates,shoeShellGaps,type ShoeDimensions} from "@g3d/core-contracts";
/** What each solver route supports for a shoe. Anything outside it is refused with
 * a reason; authored parts lists run, but are labelled as not benchmarked. */
export function assertShoeRoute(d:ShoeDimensions,shell:boolean,elementOrder:number|undefined):void{
 if(!d.arrangement)return;
 if(!shell){if(elementOrder!==2)throw Error(`${shoePad(d)?"Physical":"Unpadded physical"} shoe requires Tet10; Tet4 is not qualified.`);return;}
 if(shoePad(d))throw Error("Shell FE cannot model a pad on this shoe layout yet. Use 3D Solid Tet10, or turn the pad off.");
 const gaps=shoeShellGaps(shoePlates(d));
 if(gaps.length)throw Error(`Shell FE needs plate centrelines to meet: ${gaps.join("; ")}. Extend the gusset or web to the centre of the other plate, or use 3D Solid Tet10.`);
}
/** Stress stations are defined for the benchmark layouts and for plates welded straight to the pipe. */
export const shoeStressSupported=(d:ShoeDimensions)=>!(d.arrangement==="PARTS"&&shoePad(d));
export const shoeMethodLabel=(d:ShoeDimensions|undefined,method:string)=>d?.arrangement==="PARTS"?`${method}, not benchmarked`:method;
