import {PAD_WELD,shoeJoints,type DisplayUnit,type ShoeCarrier,type ShoeDimensions,type ShoeJoint,type ShoeWeldType} from "@g3d/core-contracts";
import {NumberField} from "./NumberField";
import {setShoeBeads,setShoeWeld} from "./shoePartsEdit";
import {displayToMeters,formatLength,metersToDisplay} from "./units";
const TYPES:Record<ShoeWeldType,string>={fillet:"Fillet, all round","one-side":"Fillet, one side",groove:"Full penetration"};
export function ShoeWeldList({shoe,carrier,displayUnit,onChange}:{shoe:ShoeDimensions;carrier:ShoeCarrier;displayUnit:DisplayUnit;onChange:(d:ShoeDimensions)=>void}){
 const {welds:_w,...bare}=shoe;let joints:ShoeJoint[]=[];
 if(shoe.welds)try{joints=shoeJoints(shoe,carrier);}catch{/* Invalid sizes are reported above the list. */}
 const total=joints.reduce((s,j)=>s+(j.on?j.lengthM:0),0),show=(m:number)=>Number(metersToDisplay(m,displayUnit).toFixed(4));
 // An empty box means "use the default", which is shown as the placeholder.
 const number=(j:ShoeJoint,label:string,key:"legM"|"lengthM",fallback:number)=>{const own=shoe.welds?.[key]?.[j.id];
  return <NumberField label={`${label} (${displayUnit})`} ariaLabel={`Weld ${j.id} ${label.toLowerCase()}`} value={own===undefined?undefined:metersToDisplay(own,displayUnit)} placeholder={String(show(fallback))} onChange={v=>{if(v===undefined)onChange(setShoeWeld(shoe,j.id,{[key]:null}));else if(v>0)onChange(setShoeWeld(shoe,j.id,{[key]:displayToMeters(v,displayUnit)}));}}/>;};
 return <div className="space-y-1"><label className="flex gap-1"><input type="checkbox" checked={Boolean(shoe.welds)} onChange={e=>onChange(e.target.checked?{...shoe,welds:{}}:bare)}/>Weld lines</label>
  {shoe.welds&&<label className="flex gap-1"><input type="checkbox" checked={Boolean(shoe.welds.beads)} onChange={e=>onChange(setShoeBeads(shoe,e.target.checked))}/>Solid weld beads (Tet10 only)</label>}
  {shoe.welds&&<details className="rounded border border-slate-700 p-1"><summary>Welds: {joints.filter(j=>j.on).length} of {joints.length} joints, {formatLength(total,displayUnit,0)} total</summary>
   <p>{shoe.welds.beads?"Fillet beads are part of the solid and its FE model. They stop two legs short of the shoe base. Full-penetration welds add no bead.":"Weld lines are for the drawing and length take-off."} A shorter length is centred on each run. It does not weaken the FE model, which joins every part over its whole contact.</p>
   {joints.map(j=><div key={j.id} className="border-t border-slate-700 py-1"><label className="flex gap-1"><input type="checkbox" aria-label={`Weld ${j.id}`} checked={j.on} onChange={e=>onChange(setShoeWeld(shoe,j.id,{on:e.target.checked}))}/><span>{j.parts[0]} to {j.parts[1]}: {formatLength(j.lengthM,displayUnit,0)}</span></label>
    <div className="grid grid-cols-3 items-end gap-1">{j.id===PAD_WELD?<span>Type<br/>{TYPES.fillet}</span>:<label>Type<select aria-label={`Weld ${j.id} type`} className="w-full rounded bg-slate-950 p-1" value={j.type} onChange={e=>onChange(setShoeWeld(shoe,j.id,{type:e.target.value as ShoeWeldType}))}>{Object.entries(TYPES).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>}
     {j.type==="groove"?<span>No leg</span>:number(j,"Leg","legM",shoe.weldLegM)}{number(j,"Length","lengthM",j.fullLengthM)}</div></div>)}
  </details>}</div>;
}
