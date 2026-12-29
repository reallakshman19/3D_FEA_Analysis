import {useState} from "react";
import type {ShellWrcLoadSet,Vec3} from "@g3d/core-contracts";
import {AXIS_NAMES,orthogonalDirections,wrcFrame,wrcToGlobal,globalToWrc,type AxisName} from "./wrcGlobalAxes";
export function WrcGlobalLoadPanel({loads,angleDeg,onApply}:{loads:ShellWrcLoadSet;angleDeg:number;onApply:(w:ShellWrcLoadSet)=>void}){
 const [axis,A]=useState<AxisName>("+Y"),[zero,Z]=useState<AxisName>("+X");
 const [fields,F]=useState<string[]|null>(null);
 const frame=wrcFrame(axis,zero,angleDeg),initial=wrcToGlobal(loads,frame),values=fields??[...initial.F,...initial.M].map(String);
 const valid=values.every(v=>v.trim()!==""&&Number.isFinite(Number(v)));
 return <details className="rounded border border-slate-700 p-2 text-[10px]">
  <summary>Global load input (CAESAR II convention)</summary>
  <p>Y-up source convention; choose shell axis and 0° radial direction. N and N·m, no pressure thrust added. Converted local loads are separately mapped to CAD forces.</p>
  <div className="flex gap-2">
   <label>Shell axis<select aria-label="Global shell axis" value={axis} onChange={e=>{const a=e.target.value as AxisName;A(a);Z(orthogonalDirections(a).includes(zero)?zero:orthogonalDirections(a)[0]);F(null)}}>{AXIS_NAMES.map(d=><option key={d}>{d}</option>)}</select></label>
   <label>0° direction<select aria-label="Global zero direction" value={zero} onChange={e=>{Z(e.target.value as AxisName);F(null)}}>{orthogonalDirections(axis).map(d=><option key={d}>{d}</option>)}</select></label>
  </div>
  <div className="grid grid-cols-3 gap-1.5">{["Fx","Fy","Fz","Mx","My","Mz"].map((k,i)=><label key={k}>{k} ({i<3?"N":"N·m"})<input aria-label={"Global "+k} value={values[i]} type="number" onChange={e=>F(values.map((v,j)=>i===j?e.target.value:v))} className="w-full rounded bg-slate-950 p-1"/></label>)}</div>
  <button disabled={!valid} onClick={()=>{onApply(globalToWrc(values.slice(0,3).map(Number) as Vec3,values.slice(3).map(Number) as Vec3,frame));F(null)}} className="mt-1 rounded bg-sky-800 px-2 py-1 disabled:opacity-40">Apply converted global loads</button>
  {!valid&&<p className="text-amber-300">All six components required; blank is not zero.</p>}
 </details>
}
