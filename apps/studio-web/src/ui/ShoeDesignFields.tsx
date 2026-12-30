import {useState} from "react";
import {reducedWall,type DisplayUnit} from "@g3d/core-contracts";
import {NumberField} from "./NumberField";
import {paToPressure,pressureToPa,type PressureUnit} from "./pvPipingLibrary";
import type {PvComponentSpec} from "./pvPipingTypes";
import {displayToMeters,formatLength,metersToDisplay} from "./units";
/** Design data of a shoe, entered once. It fills in the hand check, and the FE model on request. */
export function ShoeDesignFields({spec,displayUnit,onChange}:{spec:PvComponentSpec;displayUnit:DisplayUnit;onChange:(s:PvComponentSpec)=>void}){
 const [unit,setUnit]=useState<PressureUnit>("bar"),mill=spec.millTolerancePct,left=reducedWall(spec.wallThicknessM,mill??0,spec.corrosionAllowanceM),mm=displayUnit==="mm"?2:4;
 return <div className="space-y-1 rounded border border-slate-700 p-1.5"><div className="flex justify-between"><b>Design data</b><label>Pressure in <select aria-label="Design pressure unit" className="rounded bg-slate-950" value={unit} onChange={e=>setUnit(e.target.value as PressureUnit)}>{(["bar","MPa","psi","kPa"] as const).map(u=><option key={u}>{u}</option>)}</select></label></div>
  <div className="grid grid-cols-3 items-end gap-2">
   <NumberField label={`Pressure (${unit})`} ariaLabel="Design pressure" value={paToPressure(spec.designPressurePa,unit)} onChange={v=>{if(v!==undefined&&v>=0)onChange({...spec,designPressurePa:pressureToPa(v,unit)});}}/>
   <NumberField label={`Corrosion allowance (${displayUnit})`} value={metersToDisplay(spec.corrosionAllowanceM,displayUnit)} onChange={v=>{if(v!==undefined&&v>=0)onChange({...spec,corrosionAllowanceM:displayToMeters(v,displayUnit)});}}/>
   <NumberField label="Mill tolerance (%)" placeholder="Not entered" value={mill} onChange={v=>{if(v===undefined||v>=0&&v<100)onChange({...spec,millTolerancePct:v});}}/>
  </div>
  <p role={left>0?undefined:"alert"} className={left>0?"":"text-red-300"}>{left>0?`Wall left: ${formatLength(left,displayUnit,mm)} of ${formatLength(spec.wallThicknessM,displayUnit,mm)}${mill===undefined?", before mill tolerance":""}.`:"Corrosion allowance and mill tolerance use up the whole pipe wall."}</p>
  <p className="text-amber-300">These values fill in the hand check under Simulate. To use them in the FE model too, tick the boxes under Pressure and wall there.</p></div>;
}
