import {useState} from "react";
import {defaultShoe,isEvenShoe,shoePad,shoePlateCounts,SHOE_ARRANGEMENTS,type DisplayUnit,type ShoeCarrier,type ShoeDimensions} from "@g3d/core-contracts";
import {NumberField} from "./NumberField";
import type {PvComponentSpec} from "./pvPipingTypes";
import {shoeError} from "./pvShoeBuilder";
import {ShoePartsTable} from "./ShoePartsTable";
import {chooseShoeLayout,setShoeCounts,setShoePad,setShoeSize,type ShoeLayoutChoice} from "./shoePartsEdit";
import {ShoeWeldList} from "./ShoeWeldList";
import {displayToMeters,metersToDisplay} from "./units";
type SizeKey=Exclude<keyof ShoeDimensions,"arrangement"|"plates"|"pad"|"welds">;
const LABELS:Record<SizeKey,string>={webLengthM:"Web length",webThicknessM:"Web thickness",gussetSpanM:"Gusset span",gussetThicknessM:"Gusset thickness",gussetSpacingM:"Gusset center spacing",heightM:"Shoe height from carrier OD",padLengthM:"Pad length",padArcWidthM:"Pad arc width",padThicknessM:"Pad thickness",weldLegM:"Weld leg (source station metadata)"};
const PLATE_SIZES:SizeKey[]=["webLengthM","webThicknessM","gussetSpanM","gussetThicknessM","gussetSpacingM"],PAD_SIZES:SizeKey[]=["padLengthM","padArcWidthM","padThicknessM"];
const plural=(n:number,s:string)=>`${n} ${s}${n===1?"":"s"}`;
export function ShoeFields({spec,displayUnit,onChange}:{spec:PvComponentSpec;displayUnit:DisplayUnit;onChange:(s:PvComponentSpec)=>void}){
 const [error,setError]=useState<string|null>(null);
 const d=spec.shoe??defaultShoe(),parts=d.arrangement==="PARTS",pad=Boolean(shoePad(d)),{webs,gussets}=shoePlateCounts(d),even=isEvenShoe(d);
 const stored=shoeError(spec);
 const carrier:ShoeCarrier={outerRadiusM:spec.innerDiameterM/2+spec.wallThicknessM,wallM:spec.wallThicknessM,lengthM:spec.lengthM};
 const commit=(shoe:ShoeDimensions)=>{const next={...spec,shoe};setError(shoeError(next));onChange(next);};
 const shown=(Object.keys(LABELS) as SizeKey[]).filter(k=>PAD_SIZES.includes(k)?pad:k==="gussetSpacingM"?(!d.arrangement||parts&&even&&gussets>1):!(parts&&!even&&PLATE_SIZES.includes(k)));
 const count=(label:string,value:number,other:number,set:(n:number)=>ShoeDimensions)=><NumberField label={label} value={value} step={1} onChange={v=>{if(v!==undefined&&Number.isInteger(v)&&v>=0&&v<=8&&v+other>0&&v!==value)commit(set(v));}}/>;
 return <section className="space-y-2 border rounded border-sky-800 p-2"><b className="block">Pipe shoe · plate arrangement</b>
  <label className="block">Arrangement<select aria-label="Shoe arrangement" className="w-full rounded bg-slate-950" value={d.arrangement??"padded"} onChange={e=>commit(chooseShoeLayout(d,e.target.value as ShoeLayoutChoice))}>
   <option value="padded">Padded E (existing)</option>{Object.entries(SHOE_ARRANGEMENTS).map(([k,v])=><option key={k} value={k}>Unpadded {k}: {v}</option>)}
   <option value="two-webs">2 webs + 1 gusset (editable parts)</option>
   <option value="PARTS">{parts?`Custom parts: ${plural(webs,"web")}, ${plural(gussets,"gusset")}${pad?", pad":""}`:"Custom parts (start from this layout)"}</option>
  </select></label>
  {even?<div className="grid grid-cols-2 gap-2">{count("Number of webs",webs,gussets,n=>setShoeCounts(d,n,gussets))}{count("Number of gussets",gussets,webs,n=>setShoeCounts(d,webs,n))}</div>
   :<p>{plural(webs,"web")}, {plural(gussets,"gusset")}, placed one by one. {parts&&<button type="button" className="underline text-sky-300" onClick={()=>commit(setShoeCounts(d,webs,gussets))}>Space evenly</button>}</p>}
  <label className="flex gap-1"><input type="checkbox" checked={pad} onChange={e=>commit(setShoePad(d,e.target.checked))}/>Reinforcing pad</label>
  <div className="grid grid-cols-2 gap-2">{shown.map(k=><NumberField key={k} label={`${LABELS[k]} (${displayUnit})`} value={metersToDisplay(d[k],displayUnit)} onChange={v=>{if(v!==undefined)commit(setShoeSize(d,k,displayToMeters(v,displayUnit)));}}/>)}</div>
  {(stored??error)&&<p role="alert" className="text-red-300">{stored??`Not applied: ${error}`}</p>}
  <ShoePartsTable shoe={d} carrier={carrier} displayUnit={displayUnit} onChange={commit}/>
  <ShoeWeldList shoe={d} carrier={carrier} displayUnit={displayUnit} onChange={commit}/>
  {parts?<p className="text-amber-300">Custom parts are not benchmarked. The solid joins pipe, pad and plates without weld beads.{pad?" With a pad, use 3D Solid Tet10: shell FE and weld stress stations do not support it yet.":""}</p>
   :<p className="text-amber-300">Shoe shell uses explicit welded plate midsurfaces; physical solid CAD joins carrier, pad and plates, without explicit weld beads. Weld toe stress qualification is separate.</p>}</section>;
}
