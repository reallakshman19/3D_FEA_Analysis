import {useState} from "react";
import {attachmentGeometryKey,ZERO_WRC,type FeaStudySpec,type ShellWrcLoadSet,type SolidNode} from "@g3d/core-contracts";
import type {PvComponentSpec} from "./pvPipingTypes";
import {attachmentSpecs,ligamentPairs} from "./pvMultiShellGeometry";
import {buildWrcBenchmarkFaceActions} from "./pvWrcFaceActions";
export function multiWrcActions(node:SolidNode,spec:PvComponentSpec,loads:Record<string,ShellWrcLoadSet>){
 if(spec.designPressurePa>0)throw Error("Multi-attachment pressure setup requires explicit wetted face selection; automatic combined pressure is not qualified.");
 const out=attachmentSpecs(spec).map((s,i)=>{
  const name=i===0?"A1":spec.additionalAttachments![i-1].id,w=loads[name]??ZERO_WRC;
  if(Object.values(w).some(x=>!Number.isFinite(x)))throw Error("Invalid signed wrench.");
  const a=buildWrcBenchmarkFaceActions(node.id,s,w,node.transform,0);
  return {...a,loads:a.loads.map(l=>{if(l.kind!=="wrench")throw Error("Unexpected attachment load type");return {...l,id:"multi_wrc_"+name,targets:l.targets.map(t=>({...t,entityId:920000+i}))}})};
 });
 return {constraints:out[0].constraints,loads:out.flatMap(a=>a.loads)};
}
export function MultiAttachmentStudyPanel({node,spec,study,onStudyChange}:{node:SolidNode;spec:PvComponentSpec;study:FeaStudySpec;onStudyChange:(s:FeaStudySpec)=>void}){
 const [err,setErr]=useState(""),loads=study.attachmentWrcLoads??{};
 const ids=["A1",...(spec.additionalAttachments??[]).map(r=>r.id)];
 const update=(id:string,k:keyof ShellWrcLoadSet,v:number)=>{
  const next={...loads,[id]:{...(loads[id]??ZERO_WRC),[k]:v}};
  // Remove stale managed loads on edit; require explicit Apply again.
  onStudyChange({...study,attachmentWrcLoads:next,loads:study.loads.filter(l=>!l.id.startsWith("multi_wrc_")),cachedResultAssetHash:undefined});
 };
 return <section className="space-y-2 rounded border border-sky-800 p-2">
 <b>Shared shell · signed loads by attachment</b>
 <p className="text-amber-300">WRC 537 individual screening is not an assembly solution. Combined general shell and Tet10 use a single host. Solid appendages require an explicit equivalent-footprint shell or physical Tet10.</p>
 {ids.map((id,i)=><div key={id} className="rounded border border-slate-700 p-1"><b>{id} · {attachmentSpecs(spec)[i].attachmentKind}</b><div className="grid grid-cols-3 gap-1">{(Object.keys(ZERO_WRC) as (keyof ShellWrcLoadSet)[]).map(k=><label key={k}>{id} {k} ({k.startsWith("M")?"N·m":"N"})<input type="number" className="w-full bg-slate-950" value={loads[id]?.[k]??0} onChange={e=>update(id,k,Number(e.target.value))}/></label>)}</div></div>)}
 {ligamentPairs(spec).filter(p=>p.gap<p.limit).map(p=><p className="text-amber-300" key={p.a+":"+p.b}>Close attachment spacing {p.a+1}–{p.b+1}; independent empirical checks do not capture interaction.</p>)}
 <button type="button" className="w-full rounded bg-sky-800 p-1" onClick={()=>{try{const a=multiWrcActions(node,spec,loads);onStudyChange({...study,attachmentWrcLoads:loads,managedAttachmentGeometry:attachmentGeometryKey(node),analysisType:"linear_static",meshSettings:{...study.meshSettings,useWrcPolarBenchmark:false},constraints:[...study.constraints.filter(c=>c.id!=="wrc_benchmark_end_clamps"),...a.constraints],loads:[...study.loads.filter(l=>!l.id.startsWith("multi_wrc_")&&!l.id.startsWith("wrc_benchmark_")),...a.loads]});setErr("")}catch(e){setErr(String(e))}}}>Apply all attachment wrenches and end restraints</button>
 {err&&<p role="alert">{err}</p>}
 </section>;
}
