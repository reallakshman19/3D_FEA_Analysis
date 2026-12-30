import {useState} from "react";
import {PAD_WELD,shoeJointThroat,shoeLegForThroat,shoeWeldFillet,shoeWeldNotes,shoeWeldSection,type DisplayUnit,type ShoeCarrier,type ShoeDimensions,type ShoeJoint,type ShoeWeldProfile} from "@g3d/core-contracts";
import {NumberField} from "./NumberField";
import {ShoeWeldSketch} from "./ShoeWeldSketch";
import {copyShoeWeldProfile,setShoeWeld} from "./shoePartsEdit";
import {displayToMeters,metersToDisplay} from "./units";
/** Cross-section of one weld: legs, throat, face, gap and bevel, with a sketch. */
export default function ShoeWeldDetail({shoe,joint:j,joints,carrier,displayUnit,onChange}:{shoe:ShoeDimensions;joint:ShoeJoint;joints:readonly ShoeJoint[];carrier:ShoeCarrier;displayUnit:DisplayUnit;onChange:(d:ShoeDimensions)=>void}){
 const [refused,setRefused]=useState(""),s=shoeWeldSection(shoe,j),own=shoe.welds?.profile?.[j.id]??{},fillet=shoeWeldFillet(j.type),kind=j.id===PAD_WELD?"":j.id.endsWith("-base")?"plate":"gusset",show=(m:number)=>Number(metersToDisplay(m,displayUnit).toFixed(displayUnit==="mm"?2:4));
 const edit=(profile:{[K in keyof ShoeWeldProfile]?:ShoeWeldProfile[K]|null})=>{setRefused("");onChange(setShoeWeld(shoe,j.id,{profile}));};
 // An empty box goes back to the default, which is shown as the placeholder. Zero is a real gap or depth.
 const length=(key:"plateLegM"|"faceM"|"gapM"|"penetrationM"|"depthM"|"rootFaceM",label:string)=><NumberField label={`${label} (${displayUnit})`} ariaLabel={`Weld ${j.id} ${label.toLowerCase()}`} value={own[key]===undefined?undefined:show(own[key]!)} placeholder={String(show(s[key]))}
  onChange={v=>{if(v===undefined)edit({[key]:null});else if(v>0||v===0&&key!=="plateLegM"&&key!=="depthM")edit({[key]:displayToMeters(v,displayUnit)});}}/>;
 const throat=(v:number|undefined)=>{if(!v||v<=0)return;const leg=shoeLegForThroat(shoe,j,displayToMeters(v,displayUnit));
  if(leg===null){setRefused("This throat cannot be reached with this face and gap.");return;}
  setRefused("");onChange(setShoeWeld(shoe,j.id,{legM:leg,profile:{plateLegM:null}}));};
 const sides=<label>Bevel on<select aria-label={`Weld ${j.id} bevel sides`} className="w-full rounded bg-slate-950 p-1" value={s.sides} onChange={e=>edit({sides:e.target.value==="1"?1:null})}><option value={2}>Both sides</option><option value={1}>One side</option></select></label>;
 const angle=<NumberField label="Groove angle (deg)" ariaLabel={`Weld ${j.id} groove angle`} value={own.bevelDeg} placeholder={String(s.bevelDeg)} onChange={v=>{if(v===undefined)edit({bevelDeg:null});else if(v>0&&v<90)edit({bevelDeg:v});}}/>;
 const same=joints.filter(o=>o.id!==j.id&&kind&&(o.id.endsWith("-base")?"plate":o.id===PAD_WELD?"":"gusset")===kind);
 return <div className="space-y-1"><ShoeWeldSketch shoe={shoe} joint={j}/>
  <div className="grid grid-cols-3 items-end gap-1">{fillet?<>
   <NumberField label={`Throat (${displayUnit})`} ariaLabel={`Weld ${j.id} throat`} value={show(shoeJointThroat(shoe,j))} onChange={throat}/>
   {length("plateLegM",`Leg on ${j.parts[0]}`)}
   <label>Face<select aria-label={`Weld ${j.id} face`} className="w-full rounded bg-slate-950 p-1" value={s.face} onChange={e=>edit(e.target.value==="flat"?{face:null,faceM:null}:{face:e.target.value as "convex"|"concave"})}><option value="flat">Flat</option><option value="convex">Bulging (convex)</option><option value="concave">Hollow (concave)</option></select></label>
   {s.face!=="flat"&&length("faceM",s.face==="concave"?"Hollow depth":"Bulge height")}{length("gapM","Root gap")}{length("penetrationM","Extra penetration")}</>
   :<>{sides}{angle}{j.type==="partial"?length("depthM","Bevel depth"):length("rootFaceM","Root face")}{length("gapM","Root gap")}</>}</div>
  {refused&&<p role="alert" className="text-red-300">{refused}</p>}
  {fillet?<p>Typing a throat sets both legs, rounded up to 0.1 mm. The throat is the smallest one along the weld: a web away from the top of the pipe has less throat outside than the same leg gives on a flat plate. The plate edge is taken as cut to the shape of the pipe; if it is cut straight, enter the root gap that leaves.</p>
   :j.type==="groove"?<p>A full-penetration weld counts the whole plate thickness. Its bevel details are for the drawing only.</p>:<p>The throat is the bevel depth of all sides together.</p>}
  {shoeWeldNotes(shoe,j,carrier).map(n=><p key={n} className="text-amber-300">{n}</p>)}
  {same.length>0&&<button type="button" className="w-full rounded bg-slate-800 p-1" onClick={()=>onChange(copyShoeWeldProfile(shoe,j.id,same.map(o=>o.id)))}>Use this type and profile on all {kind==="plate"?"plate-to-pipe":"web-to-gusset"} welds</button>}</div>;
}
