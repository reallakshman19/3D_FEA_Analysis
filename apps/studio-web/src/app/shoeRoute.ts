import {shoeBaseLoads,shoePad,shoePlates,shoeShellGaps,type ShoeDimensions,type ShoeLoads} from "@g3d/core-contracts";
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
/** In a shell, plates in one line leave the base as a line, which cannot be turned about itself.
 * It also centres a pad on the pipe wall, so pressure does not bend the wall under the pad: at the
 * pad edge the shell gave 100 MPa where the CalculiX solid gave 177. */
export function assertShoeLoadRoute(d:ShoeDimensions,shell:boolean,loads:ShoeLoads|undefined,pressure=false):void{
 if(shell&&pressure&&shoePad(d))throw Error("Shell FE misses much of the pad-edge stress that pressure causes. Use 3D Solid Tet10 for a shoe with a pad and pressure.");
 if(!shell||!loads)return;
 const plates=shoePlates(d),b=shoeBaseLoads(loads,d.heightM),inLine=(kind:"web"|"gusset",at:"zM"|"xM")=>plates.every(p=>p.kind===kind&&Math.abs(p[at]-plates[0][at])<1e-9);
 const blocked=inLine("web","zM")&&b.MC!==0?["MC","WC"]:inLine("gusset","xM")&&b.ML!==0?["ML","WL"]:null;
 if(blocked)throw Error(`Shell FE cannot tilt this shoe with ${blocked[0]}, or with ${blocked[1]} away from the base height, because its plates stand in one line. Use 3D Solid Tet10.`);
}
export const shoeMethodLabel=(d:ShoeDimensions|undefined,method:string,benchmarked=false)=>{
 const full=d?.welds?.beads?`${method} with weld beads`:method;
 return d?.arrangement==="PARTS"||d?.welds?.beads?`${full}, ${benchmarked?"compared with CalculiX":"not benchmarked"}`:full;
};
