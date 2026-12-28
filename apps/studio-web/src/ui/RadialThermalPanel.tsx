import {useState} from "react";
import {attachmentGeometryKey,composeTransformMat4,transformPointMat4,normalizeVec3,subVec3,radialThermalReference,type FeaStudySpec,type SolidNode,type Vec3,type ThermalResultPayload} from "@g3d/core-contracts";
export function radialThermalSetup(node:SolidNode,ti:number,to:number,k:number,layers:number):Pick<FeaStudySpec,"radialThermal"|"thermalSettings"|"constraints"|"loads">{
 const m=node.metadata,ri=Number(m?.pvIdM)/2,t=Number(m?.pvWtM),L=Number(m?.pvLengthM),ro=ri+t;
 if(m?.pvKind!=="pipe_spool"||![ri,t,L,ti,to,k].every(Number.isFinite)||Math.min(ri,t,L,k)<=0||!Number.isInteger(layers)||layers<2||layers>512||node.transform.scale.some(x=>Math.abs(x-1)>1e-8))throw Error("Use an unscaled hollow pipe spool with positive dimensions and conductivity.");
 const A=composeTransformMat4(node.transform),p=(v:Vec3)=>transformPointMat4(A,v),origin=p([0,-L/2,0]),dir=(v:Vec3)=>normalizeVec3(subVec3(p(v),p([0,0,0]))),axis=dir([0,1,0]);
 const face=(entityId:number,rad:number,refRad:number,n:Vec3)=>({nodeId:node.id,kind:"face" as const,entityId,signature:`pt:${p([0,0,rad]).join(",")}|n:${dir(n).join(",")}|tol:${t*.15}|cylinder:${rad},${refRad}|axis:${axis.join(",")}|origin:${origin.join(",")}`});
 return {radialThermal:{geometryKey:attachmentGeometryKey(node),origin,axis,innerM:ri,outerM:ro,lengthM:L,conductivityWmK:k,insideC:ti,outsideC:to,layers},thermalSettings:{referenceTempC:20,boundaries:[{id:"radial_thermal_inner",kind:"fixed_temp",targets:[face(940001,ri,ri+t/2,[0,0,-1])],temperatureC:ti},{id:"radial_thermal_outer",kind:"fixed_temp",targets:[face(940002,ro,ro+t/2,[0,0,1])],temperatureC:to}]},constraints:[],loads:[]};
}
export function RadialThermalPanel({node,study,result,onChange}:{node:SolidNode;study:FeaStudySpec;result?:ThermalResultPayload|null;onChange:(s:FeaStudySpec)=>void}){
 const [ti,Ti]=useState(study.radialThermal?.insideC??100),[to,To]=useState(study.radialThermal?.outsideC??0),[k,K]=useState(study.radialThermal?.conductivityWmK??1),[layers,N]=useState(study.radialThermal?.layers??32),[error,E]=useState("");
 const ref=study.radialThermal?radialThermalReference(study.radialThermal):undefined;
 return <details className="rounded border border-sky-800 p-2 text-[11px]" open={Boolean(study.radialThermal)}><summary className="font-semibold text-sky-300">Radial wall thermal benchmark · skirt T1</summary>
 <p>Adiabatic ends, fixed inside and outside temperatures. Source CalculiX millimetre deck conductivity 1 corresponds to 1000 W/(m·K); choose explicitly. Shell route uses radial 1D layered FE, not a general shell thermal field; Thin homogeneous radial thermal-stress coupling is available with explicit clamps and Coupled Thermal-Stress; thick wall mechanical shell remains unqualified.</p>
 <div className="grid grid-cols-2 gap-1">{[["Inside temperature (°C)",ti,Ti],["Outside temperature (°C)",to,To],["Conductivity (W/m·K)",k,K],["Radial FE layers",layers,N]].map(([label,value,set])=><label key={String(label)}>{String(label)}<input type="number" className="w-full bg-slate-950" value={Number(value)} onChange={e=>(set as (v:number)=>void)(Number(e.target.value))}/></label>)}</div>
 <button type="button" className="w-full rounded bg-sky-800 p-1" onClick={()=>{try{onChange({...study,...radialThermalSetup(node,ti,to,k,layers),analysisType:"thermal_steady",harmonicCylinder:undefined,branchFlex:undefined,bearingStudy:undefined,bucklingCylinder:undefined,meshSettings:{...study.meshSettings,useWrcPolarBenchmark:false}});E("");}catch(e){E(String(e))}}}>Apply radial thermal boundaries</button>
 {ref&&<p>Independent reference: mid {ref.referenceMidC.toFixed(6)} °C; heat {ref.referenceHeatW.toFixed(6)} W.</p>}
 {result?.radialSummary&&result.radialSummary.key===JSON.stringify(study.radialThermal)&&<p>{result.radialSummary.method}: mid {result.radialSummary.midC.toFixed(6)} °C; heat {result.radialSummary.heatW.toFixed(6)} W.</p>}
 {error&&<p role="alert">{error}</p>}</details>
}
