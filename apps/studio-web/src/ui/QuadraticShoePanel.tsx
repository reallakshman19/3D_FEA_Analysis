import {useState} from "react";
import type {Generic3dDocument,ShoeMeshOptions,QuadraticShoeExport} from "@g3d/core-contracts";
type Run=(doc:Generic3dDocument,nodeId:string,options:ShoeMeshOptions)=>Promise<QuadraticShoeExport>;
export function QuadraticShoePanel({doc,nodeId,run,busy}:{doc:Generic3dDocument;nodeId:string;run:Run;busy:boolean}){
 const [o,O]=useState<ShoeMeshOptions>({fineM:.01,coarseM:.04,wallLayers:1,padLayers:1}),[status,S]=useState(""),[running,R]=useState(false);
 const download=(name:string,text:string)=>{const u=URL.createObjectURL(new Blob([text],{type:"text/plain"})),a=document.createElement("a");a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
 return <details className="rounded border border-sky-800 p-2 text-[11px]"><summary className="font-semibold text-sky-300">Quadratic padded E shoe · symmetric W benchmark</summary>
 <p>Physical outside pad, no weld bead, rigid vertical base action −1 kN full structure. Explicit two symmetry planes, quarter-only Hex20R; not WL/WC, friction/contact or weld qualification. Validates full actual CAD and both trimmed pad gauges before export.</p>
 <div className="grid grid-cols-2 gap-1">{([["fineM","Shoe local size (mm)",1000],["coarseM","Shoe coarse size (mm)",1000],["wallLayers","Carrier wall layers",1],["padLayers","Pad layers",1]] as const).map(([k,label,f])=><label key={k}>{label}<input aria-label={label} type="number" className="w-full bg-slate-950" value={o[k]*f} onChange={e=>O({...o,[k]:Number(e.target.value)/f})}/></label>)}</div>
 <button className="w-full bg-sky-800 p-1 disabled:opacity-45" disabled={busy||running} onClick={async()=>{R(true);S("Checking full CAD and quarter block geometry…");try{const {receipt,deck}=await run(doc,nodeId,o);download("quadratic-shoe.inp",deck);download("quadratic-shoe.receipt.json",JSON.stringify(receipt,null,2));S(`Exported ${receipt.mesh.cells.length} physical quarter Hex20R; two CAD-bound gauges; external solve not run.`);}catch(e){S(String(e));}finally{R(false);}}}>Generate shoe W benchmark deck</button><p role="status">{status}</p></details>;
}
