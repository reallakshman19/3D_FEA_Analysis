import type {DisplayUnit} from "@g3d/core-contracts";
import {NumberField} from "./NumberField";
import {lookupPipeDimensionsM,matchPipeSize,PIPE_SCHEDULE_TABLE,PIPE_SCHEDULES,type PipeScheduleName} from "./pvPipingLibrary";
import type {PvComponentSpec} from "./pvPipingTypes";
import {displayToMeters,metersToDisplay} from "./units";
const tidy=(m:number)=>Math.round(m*1e9)/1e9;
/** Pipe size of a shoe. The outside diameter is what a pipe size fixes, so it stays
 * put when the wall changes; typing the inside diameter changes the outside one. */
export function setShoePipe(s:PvComponentSpec,change:{odM?:number;idM?:number;wtM?:number}):PvComponentSpec{
 const od=s.innerDiameterM+2*s.wallThicknessM,wt=change.wtM??s.wallThicknessM,id=change.idM??(change.odM??od)-2*wt,size=matchPipeSize(id+2*wt,wt,s.schedule);
 return {...s,innerDiameterM:tidy(id),wallThicknessM:tidy(wt),...(size.nps?{nps:size.nps}:{}),...(size.schedule?{schedule:size.schedule}:{})};
}
export function pickShoePipe(s:PvComponentSpec,nps:string,schedule:PipeScheduleName|undefined):PvComponentSpec{
 const {odM,wtM}=lookupPipeDimensionsM(nps,schedule??"STD"),next=setShoePipe(s,{odM,wtM:schedule?wtM:s.wallThicknessM});
 return schedule?{...next,schedule}:next;
}
export function ShoePipeFields({spec,displayUnit,onChange}:{spec:PvComponentSpec;displayUnit:DisplayUnit;onChange:(s:PvComponentSpec)=>void}){
 const od=spec.innerDiameterM+2*spec.wallThicknessM,{nps,schedule}=matchPipeSize(od,spec.wallThicknessM,spec.schedule);
 const field=(label:string,m:number,set:(v:number)=>PvComponentSpec)=><NumberField label={`${label} (${displayUnit})`} value={metersToDisplay(m,displayUnit)} onChange={v=>{if(v!==undefined&&v>0)onChange(set(displayToMeters(v,displayUnit)));}}/>;
 return <div className="grid grid-cols-2 gap-2">
  <label>Pipe size<select aria-label="Pipe size" className="w-full rounded bg-slate-950 p-1" value={nps??""} onChange={e=>{if(e.target.value)onChange(pickShoePipe(spec,e.target.value,schedule));}}>{!nps&&<option value="">Custom diameter</option>}{PIPE_SCHEDULE_TABLE.map(r=><option key={r.nps} value={r.nps}>NPS {r.nps} (OD {r.odMm} mm)</option>)}</select></label>
  <label>Schedule<select aria-label="Pipe schedule" className="w-full rounded bg-slate-950 p-1 disabled:opacity-40" disabled={!nps} value={schedule??""} onChange={e=>{if(nps&&e.target.value)onChange(pickShoePipe(spec,nps,e.target.value as PipeScheduleName));}}>{!schedule&&<option value="">Custom wall</option>}{PIPE_SCHEDULES.map(s=><option key={s} value={s}>{s}{nps?` (${PIPE_SCHEDULE_TABLE.find(r=>r.nps===nps)!.schedules[s]} mm)`:""}</option>)}</select></label>
  {field("Outside Dia",od,v=>setShoePipe(spec,{odM:v}))}{field("Wall Thick t",spec.wallThicknessM,v=>setShoePipe(spec,{wtM:v}))}
  {field("Inside Dia",spec.innerDiameterM,v=>setShoePipe(spec,{idM:v}))}{field("Run / Shell L",spec.lengthM,v=>({...spec,lengthM:v}))}
 </div>;
}
