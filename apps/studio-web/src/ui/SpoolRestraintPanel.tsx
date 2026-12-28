import {useState} from "react";
import {composeTransformMat4,transformPointMat4,normalizeVec3,subVec3,type FeaStudySpec,type SolidNode,type Vec3} from "@g3d/core-contracts";
export function spoolClamp(node:SolidNode,ends:"start"|"end"|"both"){
 const m=node.metadata,ri=Number(m?.pvIdM)/2,t=Number(m?.pvWtM),L=Number(m?.pvLengthM);
 if(m?.pvKind!=="pipe_spool"||![ri,t,L].every(v=>Number.isFinite(v)&&v>0)||node.transform.scale.some(v=>Math.abs(v-1)>1e-9))throw Error("Use an unscaled hollow pipe spool.");
 const A=composeTransformMat4(node.transform),p=(v:Vec3)=>transformPointMat4(A,v),dir=(v:Vec3)=>normalizeVec3(subVec3(p(v),p([0,0,0])));
 return {id:"spool_explicit_end_clamp",kind:"fixed" as const,targets:(ends==="both"?[-1,1]:ends==="start"?[-1]:[1]).map(s=>({nodeId:node.id,kind:"face" as const,entityId:s<0?970001:970002,signature:`pt:${p([0,s*L/2,ri+t/2]).join(",")}|n:${dir([0,s,0]).join(",")}|tol:${t*.15}`}))};
}
export function SpoolRestraintPanel({node,study,onChange}:{node:SolidNode;study:FeaStudySpec;onChange:(s:FeaStudySpec)=>void}){
 const [ends,S]=useState<"start"|"end"|"both">("start"),[err,E]=useState("");
 return <details className="rounded border border-sky-800 p-2 text-[11px]"><summary className="font-semibold text-sky-300">Pipe spool end restraints</summary>
 <p>Bind a physical annular end face to a clamp. Existing supports replaced explicitly; no imported model or solver preset.</p>
 <label>Clamp position<select className="w-full bg-slate-950" value={ends} onChange={e=>S(e.target.value as typeof ends)}><option value="start">Start only</option><option value="end">End only</option><option value="both">Both ends</option></select></label>
 <button type="button" className="w-full rounded bg-sky-800 p-1" onClick={()=>{try{onChange({...study,constraints:[spoolClamp(node,ends)],bearingStudy:undefined,bucklingCylinder:undefined,harmonicCylinder:undefined,radialThermal:study.radialThermal,loads:[],meshSettings:{...study.meshSettings,useWrcPolarBenchmark:false}});E("");}catch(e){E(String(e))}}}>Apply clamps (replace loads and supports)</button>
 {err&&<p role="alert">{err}</p>}</details>;
}

export function SpoolThermalEndPanel({node,study,onChange}:{node:SolidNode;study:FeaStudySpec;onChange:(s:FeaStudySpec)=>void}){
 const b=study.thermalSettings,value=(id:string,fallback:number)=>{const x=b?.boundaries.find(x=>x.id===id);return x?.kind==="fixed_temp"?x.temperatureC:fallback;},[a,A]=useState(value("thermal_spool_start",100)),[z,Z]=useState(value("thermal_spool_end",0)),[ref,R]=useState(b?.referenceTempC??20),[err,E]=useState("");
 return <details className="rounded border border-sky-800 p-2 text-[11px]"><summary className="font-semibold text-sky-300">Spool end temperatures · axial conduction</summary>
 <p>Fixed physical end temperatures; rest adiabatic. Shell in-plane thermal FE assumes uniform temperature through thickness, unlike radial layer FE.</p>
 <label>Start temperature (°C)<input type="number" className="w-full bg-slate-950" value={a} onChange={e=>A(Number(e.target.value))}/></label>
 <label>End temperature (°C)<input type="number" className="w-full bg-slate-950" value={z} onChange={e=>Z(Number(e.target.value))}/></label>
 <label>Stress-free reference (°C)<input type="number" className="w-full bg-slate-950" value={ref} onChange={e=>R(Number(e.target.value))}/></label>
 <button type="button" className="w-full rounded bg-sky-800 p-1" onClick={()=>{try{if(![a,z,ref].every(Number.isFinite))throw Error("Enter finite temperatures.");const targets=spoolClamp(node,"both").targets;onChange({...study,analysisType:"thermal_steady",radialThermal:undefined,bearingStudy:undefined,harmonicCylinder:undefined,bucklingCylinder:undefined,loads:[],thermalSettings:{referenceTempC:ref,boundaries:[{id:"thermal_spool_start",kind:"fixed_temp",targets:[targets[0]],temperatureC:a},{id:"thermal_spool_end",kind:"fixed_temp",targets:[targets[1]],temperatureC:z}]},meshSettings:{...study.meshSettings,useWrcPolarBenchmark:false}});E("");}catch(e){E(String(e))}}}>Apply axial end temperatures</button>
 {err&&<p role="alert">{err}</p>}</details>;
}
