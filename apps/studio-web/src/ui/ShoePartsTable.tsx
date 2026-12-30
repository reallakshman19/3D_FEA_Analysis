import {useState} from "react";
import {MAX_SHOE_PLATES,shoePlates,type DisplayUnit,type ShoeCarrier,type ShoeDimensions,type ShoePlatePlan} from "@g3d/core-contracts";
import {NumberField} from "./NumberField";
import {addShoePlate,editShoePlate,removeShoePlate} from "./shoePartsEdit";
import {displayToMeters,metersToDisplay} from "./units";
const COLUMNS=[["xM","Along"],["zM","Across"],["lengthM","Length"],["thicknessM","Thick"]] as const satisfies readonly (readonly [keyof ShoePlatePlan,string])[];
export function ShoePartsTable({shoe,carrier,displayUnit,onChange}:{shoe:ShoeDimensions;carrier:ShoeCarrier;displayUnit:DisplayUnit;onChange:(d:ShoeDimensions)=>void}){
 const [full,setFull]=useState(""),plates=shoePlates(shoe);
 const add=(kind:ShoePlatePlan["kind"])=>{const next=addShoePlate(shoe,kind,carrier);if(next){setFull("");onChange(next);}else setFull(`No free position for another ${kind}. Move a plate or enlarge the shoe first.`);};
 return <details className="rounded border border-slate-700 p-1"><summary>Plates ({plates.length})</summary>
  <p>Positions are from the shoe centre, along and across the pipe ({displayUnit}).{shoe.arrangement==="PARTS"?"":" Editing a plate turns this layout into custom parts."}</p>
  {plates.map(p=><div key={p.id} className="border-t border-slate-700 py-1"><div className="flex justify-between"><b>{p.id}</b><button type="button" disabled={plates.length<2} className="text-red-300 disabled:opacity-40" onClick={()=>onChange(removeShoePlate(shoe,p.id))}>Remove {p.id}</button></div>
   <div className="grid grid-cols-4 gap-1">{COLUMNS.map(([k,label])=><NumberField key={k} label={label} ariaLabel={`${p.id} ${label.toLowerCase()}`} value={metersToDisplay(p[k],displayUnit)} onChange={v=>{if(v!==undefined)onChange(editShoePlate(shoe,p.id,{[k]:displayToMeters(v,displayUnit)}));}}/>)}</div></div>)}
  <div className="grid grid-cols-2 gap-1">{(["web","gusset"] as const).map(k=><button key={k} type="button" disabled={plates.length>=MAX_SHOE_PLATES} className="rounded bg-sky-900 p-1 disabled:opacity-40" onClick={()=>add(k)}>Add {k}</button>)}</div>{full&&<p role="alert">{full}</p>}
 </details>;
}
