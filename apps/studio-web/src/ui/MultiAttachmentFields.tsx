import {ZERO_WRC,type PvAttachment,type DisplayUnit} from "@g3d/core-contracts";
import type {PvComponentSpec} from "./pvPipingTypes";
import {ligamentPairs} from "./pvMultiShellGeometry";
import {displayToMeters,metersToDisplay} from "./units";
export function MultiAttachmentFields({spec,displayUnit,onChange}:{spec:PvComponentSpec;displayUnit:DisplayUnit;onChange:(s:PvComponentSpec)=>void}){
 const labels:Record<string,string>={stationM:"Station x",heightM:"Projection H",odM:"Outside diameter",wallM:"Wall thickness",lugLengthM:"Lug along",lugWidthM:"Lug around"};
 const rows=spec.additionalAttachments??[],replace=(i:number,p:Partial<PvAttachment>)=>onChange({...spec,additionalAttachments:rows.map((r,j)=>i===j?{...r,...p}:r)});
 return <section className="space-y-2 rounded border border-sky-800 p-2">
 <div className="flex justify-between"><b>Shared-shell attachments ({rows.length+1})</b><button type="button" disabled={rows.length>=15} className="rounded bg-sky-800 px-2" onClick={()=>onChange({...spec,additionalAttachments:[...rows,{id:"A"+Math.max(2,...rows.map(r=>Number(r.id.slice(1))+1)),kind:"nozzle",stationM:spec.lengthM*.75,angleDeg:90,odM:spec.nozzleOdM,wallM:spec.nozzleWallM,heightM:spec.nozzleHeightM,lugLengthM:.2,lugWidthM:.1,construction:"SOLID",loads:{...ZERO_WRC}}]})}>+ Add attachment</button></div>
 {rows.map((r,i)=><div key={r.id} className="rounded border border-slate-700 p-2 space-y-1">
 <div className="flex justify-between"><b>{r.id}</b><button type="button" aria-label={"Remove "+r.id} onClick={()=>onChange({...spec,additionalAttachments:rows.filter(x=>x.id!==r.id)})}>Remove</button></div>
 <div className="grid grid-cols-2 gap-1">
 <label>{r.id} type<select className="w-full bg-slate-900" value={r.kind} onChange={e=>replace(i,{kind:e.target.value as PvAttachment["kind"]})}><option value="nozzle">Nozzle</option><option value="lug">Lug</option><option value="trunnion">Trunnion</option></select></label>
 <label>{r.id} angle (°)<input type="number" className="w-full bg-slate-900" value={r.angleDeg} onChange={e=>replace(i,{angleDeg:Number(e.target.value)})}/></label>
 {r.kind==="trunnion"&&<label>{r.id} construction<select value={r.construction} onChange={e=>replace(i,{construction:e.target.value as PvAttachment["construction"]})}><option>SOLID</option><option>HOLLOW</option></select></label>}
 {(["stationM","heightM",...(r.kind==="lug"?["lugLengthM","lugWidthM"]:["odM","wallM"])] as const).map(k=><label key={k}>{r.id} {labels[k]} ({displayUnit})<input type="number" className="w-full bg-slate-900" value={Number(metersToDisplay(r[k as "stationM"],displayUnit).toFixed(8))} onChange={e=>replace(i,{[k]:displayToMeters(Number(e.target.value),displayUnit)})}/></label>)}
 </div></div>)}
 {ligamentPairs(spec).map(p=><p key={p.a+":"+p.b} className={p.gap<p.limit?"text-amber-300":"text-slate-300"}>Attachment {p.a+1}–{p.b+1}: {Math.round(1000*p.gap)} mm gap; advisory ≥{Math.round(1000*p.limit)} mm (local WRC_EMP rule, not WRC 537 code requirement).</p>)}
 </section>;
}
