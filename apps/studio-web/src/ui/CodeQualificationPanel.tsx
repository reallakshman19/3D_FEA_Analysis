import {useState} from "react";
import {checkLanlExample,codeClauseRegister,compareTypedLimit,typedLimitKey,pressureReferenceUrl,type TypedLimitInput} from "@g3d/core-contracts";
type TextFields=Pick<TypedLimitInput,"edition"|"caseLabel"|"materialSpec"|"grade"|"productForm"|"demandCitation"|"limitCitation">;
const empty:TypedLimitInput={ruleId:"VIII2-5.2.2.4",edition:"",caseLabel:"",materialSpec:"",grade:"",productForm:"",temperatureC:NaN,demandMpa:NaN,limitMpa:NaN,demandCitation:"",limitCitation:""};
const options=codeClauseRegister.filter(x=>["VIII2-5.2.2.4","B313-302.3.5-320.2","B313-302.3.6","B313-319.4.4-302.3.5"].includes(x.id));
export function saveCodeReceipt(name:string,value:unknown){
 const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
const numeric=(s:string)=>s.trim()===""?NaN:Number(s);
export function TypedStressComparison({initialDemand,caseLabel,demandCitation}:{initialDemand?:number;caseLabel?:string;demandCitation?:string}){
 const [v,V]=useState<TypedLimitInput>({...empty,demandMpa:initialDemand??NaN,caseLabel:caseLabel??"",demandCitation:demandCitation??""}),[computed,C]=useState<{input:TypedLimitInput;result:ReturnType<typeof compareTypedLimit>}>();
 const set=(p:Partial<TypedLimitInput>)=>{V({...v,...p,attestedKey:undefined});C(undefined);};
 const text=(key:keyof TextFields,label:string)=><label key={key} className="block">{label}<input aria-label={label} className="w-full bg-slate-950" type="text" value={v[key]} onChange={e=>set({[key]:e.target.value})}/></label>;
 return <div className="space-y-1">
 <p>Compare a separately classified demand with a limit entered from your verified project source. This does not calculate ASME limits, assign primary/secondary categories, or verify an edition. No SIF or stiffness factor is assumed.</p>
 <label>Clause category<select aria-label="Comparison clause" value={v.ruleId} onChange={e=>set({ruleId:e.target.value})} className="w-full bg-slate-950">{options.map(r=><option value={r.id} key={r.id}>{r.label}</option>)}</select></label>
 <div className="grid grid-cols-2 gap-1">{([["edition","Governing edition"],["caseLabel","Station, load case and classification"],["materialSpec","Material specification"],["grade","Grade"],["productForm","Product form"],["demandCitation","Demand and classification source"],["limitCitation","Limit clause / table source"]] as const).map(([key,label])=>text(key,label))}</div>
 <div className="grid grid-cols-2 gap-1">{([["temperatureC","Comparison temperature (°C)"],["demandMpa","Classified demand (MPa)"],["limitMpa","Cited limit (MPa)"]] as const).map(([key,label])=><label key={key}>{label}<input type="number" step="any" aria-label={label} value={Number.isFinite(v[key])?v[key]:""} className="w-full bg-slate-950" onChange={e=>set({...{[key]:numeric(e.target.value)},...(key==="demandMpa"&&initialDemand!==undefined?{demandCitation:""}:{})})}/></label>)}</div>
 <label className="block"><input type="checkbox" checked={v.attestedKey===typedLimitKey(v)} onChange={e=>{V({...v,attestedKey:e.target.checked?typedLimitKey(v):undefined});C(undefined);}}/> I confirm this demand, classification and limit refer to the same case and edition</label>
 <button className="w-full bg-sky-800 p-1" onClick={()=>C({input:v,result:compareTypedLimit(v)})}>Compare entered stress limit</button>
 {computed&&<div role="status"><b>Code status: UNVERIFIED</b><p>{computed.result.status==="HOLD"?"HOLD — missing or invalid evidence":computed.result.status==="WITHIN_ENTERED_LIMIT"?"Within entered limit (arithmetic only)":"Exceeds entered limit (arithmetic only)"}{computed.result.utilization!==null?" · ratio "+computed.result.utilization.toPrecision(6):""}</p><ul>{computed.result.blockers.map(x=><li key={x}>{x}</li>)}</ul><button className="w-full bg-slate-800 p-1" onClick={()=>saveCodeReceipt("typed-stress-comparison.json",{schema:"g3d-code-comparison/1",...computed})}>Export comparison receipt</button></div>}
 </div>;
}
export function CodeQualificationPanel(){
 const [bench,B]=useState<ReturnType<typeof checkLanlExample>>();
 return <details className="rounded border border-amber-800 p-2 text-[11px] space-y-2"><summary className="font-semibold text-amber-300">Engineering code qualification register</summary>
 <p>Source-linked clause inventory. A benchmark can validate arithmetic, not the whole design. Unsupported code paths remain unverified.</p>
 <button className="w-full bg-sky-800 p-1" onClick={()=>B(checkLanlExample())}>Load LANL straight-pipe benchmark</button>
 {bench&&<div className="rounded border border-slate-700 p-2" role="status"><b>Historical nominal arithmetic: {bench.referenceMatch?"REFERENCE MATCH":"REFERENCE MISMATCH"}</b><p>Computed {bench.actualPsi?.toFixed(3)} psi; published {bench.referencePsi.toFixed(1)} psi. Nominal wall only, no production tolerance loss; source temperature unspecified. Not a code-approved design value.</p><a className="underline text-sky-300" href={pressureReferenceUrl} target="_blank" rel="noreferrer">LANL 2015 worked example</a><button className="w-full bg-slate-800 p-1" onClick={()=>saveCodeReceipt("lanl-pressure-benchmark.json",{schema:"g3d-code-benchmark/1",...bench})}>Export benchmark receipt</button></div>}
 <div className="space-y-1 max-h-72 overflow-y-auto">{codeClauseRegister.map(r=><details key={r.id} className="border border-slate-700 p-1"><summary>{r.label} · {r.state==="REFERENCE_ARITHMETIC_VERIFIED"?"Reference arithmetic":"HOLD"}</summary><p>{r.id} · {r.edition}</p><p>{r.missing}</p>{r.sourceUrl&&<a className="underline text-sky-300" href={r.sourceUrl} target="_blank" rel="noreferrer">Source / edition scope</a>}</details>)}</div>
 <details className="border border-slate-700 p-1"><summary>Compare a classified demand and cited limit</summary><TypedStressComparison/></details>
 </details>;
}
