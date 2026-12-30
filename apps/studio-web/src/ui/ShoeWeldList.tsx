import {shoeJoints,type DisplayUnit,type ShoeCarrier,type ShoeDimensions,type ShoeJoint} from "@g3d/core-contracts";
import {NumberField} from "./NumberField";
import {setShoeWeld} from "./shoePartsEdit";
import {displayToMeters,formatLength,metersToDisplay} from "./units";
export function ShoeWeldList({shoe,carrier,displayUnit,onChange}:{shoe:ShoeDimensions;carrier:ShoeCarrier;displayUnit:DisplayUnit;onChange:(d:ShoeDimensions)=>void}){
 const {welds:_w,...bare}=shoe;let joints:ShoeJoint[]=[];
 if(shoe.welds)try{joints=shoeJoints(shoe,carrier);}catch{/* Invalid sizes are reported above the list. */}
 const total=joints.reduce((s,j)=>s+(j.on?j.lengthM:0),0);
 return <div className="space-y-1"><label className="flex gap-1"><input type="checkbox" checked={Boolean(shoe.welds)} onChange={e=>onChange(e.target.checked?{...shoe,welds:{}}:bare)}/>Weld lines</label>
  {shoe.welds&&<details className="rounded border border-slate-700 p-1"><summary>Welds: {joints.filter(j=>j.on).length} of {joints.length} joints, {formatLength(total,displayUnit,0)} total</summary>
   <p>Fillet welds found where parts meet. They are for the drawing and length take-off only: FE still treats every part as fully joined.</p>
   {joints.map(j=><div key={j.id} className="grid grid-cols-[1fr_5rem] items-end gap-1 border-t border-slate-700 py-1"><label className="flex gap-1"><input type="checkbox" aria-label={`Weld ${j.id}`} checked={j.on} onChange={e=>onChange(setShoeWeld(shoe,j.id,{on:e.target.checked}))}/><span>{j.parts[0]} to {j.parts[1]}<br/>{formatLength(j.lengthM,displayUnit,0)}</span></label>
    <NumberField label={`Leg (${displayUnit})`} ariaLabel={`Weld ${j.id} leg`} value={shoe.welds?.legM?.[j.id]===undefined?undefined:metersToDisplay(shoe.welds.legM[j.id],displayUnit)} placeholder={String(Number(metersToDisplay(shoe.weldLegM,displayUnit).toFixed(4)))} onChange={v=>{if(v===undefined)onChange(setShoeWeld(shoe,j.id,{legM:null}));else if(v>0)onChange(setShoeWeld(shoe,j.id,{legM:displayToMeters(v,displayUnit)}));}}/></div>)}
  </details>}</div>;
}
