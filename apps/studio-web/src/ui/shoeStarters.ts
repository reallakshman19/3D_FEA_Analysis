import {defaultShoe,evenShoePlates,type ShoeDimensions} from "@g3d/core-contracts";
import {lookupPipeDimensionsM,type PipeScheduleName} from "./pvPipingLibrary";
import type {ShoeTemplate} from "./shoeTemplates";
/** Ready-made shoes to start from. Their notes say which sizes are only assumed;
 * they carry no pressure, corrosion allowance or mill tolerance. */
function starter(name:string,note:string,pipe:[string,PipeScheduleName,number],materialId:string,webs:number,gussets:number,pad:boolean,sizes:Partial<ShoeDimensions>):ShoeTemplate{
 const {odM,wtM}=lookupPipeDimensionsM(pipe[0],pipe[1]),d:ShoeDimensions={...defaultShoe(),...sizes};
 return {name,note,materialId,outerDiameterM:odM,wallThicknessM:wtM,lengthM:pipe[2],schedule:pipe[1],shoe:{...d,arrangement:"PARTS",pad,plates:evenShoePlates(d,webs,gussets),welds:{}}};
}
export const SHOE_STARTERS:readonly ShoeTemplate[]=[
 starter('4" CS, 1 web from half UB, L=200',"Only the web of the half UB is modelled, not its flange or root radius. Assumed: Sch 40 pipe, web 5.7 mm, height 100 mm, 5 mm flat-faced fillet welds all round.",['4"',"Sch 40",.7],"mat_sa106_b",1,0,false,{webLengthM:.2,webThicknessM:.0057,heightM:.1,weldLegM:.005}),
 starter('8" CS, 2 webs + 1 gusset, L=600',"No base plate. Assumed: Sch 40 pipe, 10 mm plates, height 100 mm, webs 120 mm apart, 6 mm flat-faced fillet welds all round.",['8"',"Sch 40",1.2],"mat_sa106_b",2,1,false,{webLengthM:.6,heightM:.1}),
 starter('12" SS, 2 webs + 1 gusset, 9.53 mm pad, L=400',"No base plate; pipe, pad and plates share one material. Assumed: 316L, Sch 40 pipe, 10 mm plates, height 150 mm, webs 160 mm apart, pad 500 × 300 mm, 6 mm flat-faced fillet welds all round.",['12"',"Sch 40",1.2],"mat_sa312_316l",2,1,true,{webLengthM:.4,gussetSpanM:.16,heightM:.15,padLengthM:.5,padArcWidthM:.3,padThicknessM:.00953}),
 starter('20" CS, 3 webs + 1 gusset, 12 mm pad, L=500',"No base plate. Assumed: Sch 40 pipe, 12 mm plates, height 150 mm, outer webs 300 mm apart, pad 600 × 450 mm, 6 mm flat-faced fillet welds all round.",['20"',"Sch 40",1.5],"mat_sa106_b",3,1,true,{webLengthM:.5,webThicknessM:.012,gussetSpanM:.3,gussetThicknessM:.012,heightM:.15,padLengthM:.6,padArcWidthM:.45,padThicknessM:.012}),
];
