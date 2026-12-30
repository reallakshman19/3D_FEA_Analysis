import {useState} from "react";
/** Number input that keeps what is being typed. Every finite value is passed on at
 * once; when the field loses focus it shows the stored value again. */
export function NumberField({label,ariaLabel,value,onChange,step,placeholder}:{label:string;ariaLabel?:string;value:number|undefined;onChange:(v:number|undefined)=>void;step?:number;placeholder?:string}){
 const [draft,setDraft]=useState<string|null>(null),shown=value===undefined?"":String(Number(value.toFixed(6)));
 return <label>{label}<input type="number" aria-label={ariaLabel} step={step??"any"} placeholder={placeholder} className="w-full rounded bg-slate-950 p-1" value={draft??shown}
  onChange={e=>{setDraft(e.target.value);if(e.target.value==="")onChange(undefined);else if(Number.isFinite(Number(e.target.value)))onChange(Number(e.target.value));}} onBlur={()=>setDraft(null)}/></label>;
}
