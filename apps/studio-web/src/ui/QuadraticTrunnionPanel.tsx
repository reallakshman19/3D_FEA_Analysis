import {useState} from "react";
import type {Generic3dDocument,TrunnionMeshOptions,QuadraticTrunnionExport} from "@g3d/core-contracts";
type Run=(doc:Generic3dDocument,nodeId:string,options:TrunnionMeshOptions)=>Promise<QuadraticTrunnionExport>;
export function QuadraticTrunnionPanel({doc,nodeId,run,busy}:{doc:Generic3dDocument;nodeId:string;run:Run;busy:boolean}){
 const [o,O]=useState<TrunnionMeshOptions>({sideDivisions:4,fineRatio:.35,coarseRatio:1.5,wallLayers:2,padLayers:1,tubeLayers:2}),[status,S]=useState(""),[running,R]=useState(false);
 const download=(name:string,text:string)=>{const u=URL.createObjectURL(new Blob([text],{type:"text/plain"})),a=document.createElement("a");a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
 return <details className="rounded border border-sky-800 p-2 text-[11px]"><summary className="font-semibold text-sky-300">Quadratic wrapped EX · symmetric FA benchmark</summary>
 <p>Physical outside pad; hollow trunnion, closed carrier, rigid vertical cap +1 kN full structure. Explicit quarter symmetry. Checks added CAD volume, actual pad edge outline and four trimmed surface gauges. FA only, not moments or weld checks.</p>
 <div className="grid grid-cols-2 gap-1">{([["sideDivisions","EX side divisions"],["fineRatio","EX local size ratio"],["coarseRatio","EX coarse size ratio"],["wallLayers","EX wall layers"],["padLayers","EX pad layers"],["tubeLayers","EX tube layers"]] as const).map(([k,label])=><label key={k}>{label}<input aria-label={label} type="number" className="w-full bg-slate-950" value={o[k]} onChange={e=>O({...o,[k]:Number(e.target.value)})}/></label>)}</div>
 <button className="w-full bg-sky-800 p-1 disabled:opacity-45" disabled={busy||running} onClick={async()=>{R(true);S("Checking actual EX CAD geometry…");try{const {receipt,deck}=await run(doc,nodeId,o);download("quadratic-ex.inp",deck);download("quadratic-ex.receipt.json",JSON.stringify(receipt,null,2));S(`Exported ${receipt.mesh.cells.length} physical EX Hex20R; four CAD-bound gauges; external solve not run.`);}catch(e){S(String(e));}finally{R(false);}}}>Generate EX FA benchmark deck</button><p role="status">{status}</p></details>;
}
