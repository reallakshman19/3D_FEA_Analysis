import {shoePad,shoePlates,shoeShellGaps,type ShoeDimensions} from "@g3d/core-contracts";
/** What each solver route supports for a shoe. Anything outside it is refused with
 * a reason; authored parts lists run, but are labelled as not benchmarked. */
export function assertShoeRoute(d:ShoeDimensions,shell:boolean,elementOrder:number|undefined):void{
 if(d.welds?.beads){
  if(shell)throw Error("Shell FE cannot include solid weld beads. Use 3D Solid Tet10, or turn solid beads off.");
  if(elementOrder!==2)throw Error("A shoe with solid weld beads requires Tet10.");
 }
 if(!d.arrangement)return;
 if(!shell){if(elementOrder!==2)throw Error(`${shoePad(d)?"Physical":"Unpadded physical"} shoe requires Tet10; Tet4 is not qualified.`);return;}
 const gaps=shoeShellGaps(shoePlates(d));
 if(gaps.length)throw Error(`Shell FE needs plate centrelines to meet: ${gaps.join("; ")}. Extend the gusset or web to the centre of the other plate, or use 3D Solid Tet10.`);
}
export const shoeMethodLabel=(d:ShoeDimensions|undefined,method:string,benchmarked=false)=>{
 const full=d?.welds?.beads?`${method} with weld beads`:method;
 return d?.arrangement==="PARTS"||d?.welds?.beads?`${full}, ${benchmarked?"compared with CalculiX":"not benchmarked"}`:full;
};
