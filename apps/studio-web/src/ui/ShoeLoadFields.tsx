import {shoePipeMoments,type ShoeBaseMotion,type ShoeLoads,type ShoeStudySettings} from "@g3d/core-contracts";
import {NumberField} from "./NumberField";
/** What is typed: undefined is a blank field. A blank height follows the shoe height. */
export type ShoeLoadForm={[K in keyof ShoeLoads]?:number|undefined};
const FIELDS:Array<[Exclude<keyof ShoeLoads,"heightM">,string]>=[["W","W toward pipe (N)"],["WL","WL along pipe (N)"],["WC","WC across pipe (N)"],["ML","ML tilt along (N·m)"],["MC","MC tilt across (N·m)"],["MT","MT twist (N·m)"]];
/** The applied loads, also from studies saved when a shoe took one force only. The height
 * is kept only when it differs from the shoe height of the same geometry. */
export function shoeLoadForm(s:Omit<ShoeStudySettings,"unitDirection">&{unitDirection?:unknown}|undefined,geometryKey:string,shoeHeightM:number):ShoeLoadForm{
 const zero={W:0,WL:0,WC:0,ML:0,MC:0,MT:0};if(!s)return {...zero,W:1000};
 if(!s.loads)return {...zero,[s.direction==="along"?"WL":s.direction==="across"?"WC":"W"]:s.forceN};
 const {heightM,...rest}=s.loads;return s.geometryKey===geometryKey&&heightM!==shoeHeightM?{...rest,heightM}:rest;
}
/** The form as loads, or null while a field is blank or the height is not above the pipe. */
export function completeShoeLoads(f:ShoeLoadForm,shoeHeightM:number):ShoeLoads|null{
 const l={...f,heightM:f.heightM??shoeHeightM};return FIELDS.every(([k])=>Number.isFinite(l[k]))&&l.heightM>0?l as ShoeLoads:null;
}
/** `part` and `end` name the support in the texts. */
export function ShoeLoadFields({form,shoeHeightM,onChange,part="shoe",end="shoe base"}:{part?:string;end?:string;form:ShoeLoadForm;shoeHeightM:number;onChange:(f:ShoeLoadForm)=>void}){
 const loads=completeShoeLoads(form,shoeHeightM),at=loads&&shoePipeMoments(loads),n=(v:number)=>String(Math.round(v*100)/100);
 return <div className="space-y-1 rounded border border-slate-700 p-1"><b>{part[0].toUpperCase()+part.slice(1)} loads, all acting together</b>
  <div className="grid grid-cols-3 items-end gap-1">{FIELDS.map(([k,label])=><NumberField key={k} label={label} value={form[k]} onChange={v=>onChange({...form,[k]:v})}/>)}</div>
  <NumberField label="Height of the force above the pipe (mm)" placeholder={`${n(1000*shoeHeightM)} = ${end}`} value={form.heightM===undefined?undefined:1000*form.heightM} onChange={v=>onChange({...form,heightM:v===undefined?undefined:v/1000})}/>
  <p>Negative values reverse a load. Positive ML and MC tilt the {part} the same way as positive WL and WC, so they add to force × height. Positive MT turns anticlockwise when you look from the {end} to the pipe.</p>
  {at?<p className="text-sky-200">At the pipe surface: ML {n(at.ML)}, MC {n(at.MC)}, MT {n(at.MT)} N·m.</p>:<p className="text-amber-300">Fill in every load; use 0 where there is none.</p>}</div>;
}
export function ShoeBaseMotionTable({base,end="Shoe base"}:{base:ShoeBaseMotion;end?:string}){
 const v=(x:number|null,d:number)=>x===null?"not shown by a single-line base":x.toFixed(d);
 return <table className="w-full"><caption className="text-left">{end} at the load point</caption><tbody>
  {([["Toward pipe",base.towardUm,"µm"],["Along pipe",base.alongUm,"µm"],["Across pipe",base.acrossUm,"µm"],["Tilt along",base.tiltAlongUrad,"µrad"],["Tilt across",base.tiltAcrossUrad,"µrad"],["Twist",base.twistUrad,"µrad"]] as const).map(([k,x,u])=><tr key={k}><td>{k}</td><td>{v(x,3)}{x===null?"":" "+u}</td></tr>)}</tbody></table>;
}
