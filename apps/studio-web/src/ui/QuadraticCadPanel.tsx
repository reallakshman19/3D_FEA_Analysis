import {useState} from "react";
import type {Generic3dDocument,QuadraticCadReport} from "@g3d/core-contracts";
type Run=(doc:Generic3dDocument,id:string,divisions:number)=>Promise<QuadraticCadReport>;
export function QuadraticCadPanel({doc,nodeId,run,busy}:{doc:Generic3dDocument;nodeId:string;run:Run;busy:boolean}){
 const [n,N]=useState(2),[snapshot,T]=useState<{doc:Generic3dDocument;report:QuadraticCadReport}>(),[error,E]=useState(""),[running,R]=useState(false);
 const report=snapshot?.doc===doc&&snapshot.report.divisions===n?snapshot.report:undefined;
 const download=()=>{if(!report)return;const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:"application/json"})),a=document.createElement("a");a.href=url;a.download="quadratic-cad-topology.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 return <details className="rounded border border-sky-800 p-2 text-[11px]"><summary className="font-semibold text-sky-300">Structured quadratic CAD preflight</summary>
 <p>Uses the selected actual CAD solid. Direct quadratic meshing only on conforming 5/6-face blocks. A junction requiring partition is reported, never silently replaced by tetrahedra.</p>
 <label>Divisions per block edge<input aria-label="CAD block divisions" type="number" min={1} max={8} className="w-full bg-slate-950" value={n} onChange={e=>N(Number(e.target.value))}/></label>
 <button className="w-full rounded bg-sky-800 p-1 disabled:opacity-40" disabled={busy||running} onClick={async()=>{R(true);T(undefined);E("");try{T({doc,report:await run(doc,nodeId,n)});}catch(e){E(String(e));}finally{R(false);}}}>Check structured CAD blocks</button>
 {snapshot&&!report&&<p>CAD or divisions changed; run preflight again.</p>}{running&&<p>Inspecting CAD topology…</p>}{error&&<p role="alert">{error}</p>}
 {report&&<><p role="status">{report.status==="mesh_only"?"Mesh only":report.status==="partition_required"?"CAD partition required":"Meshing refused"}: {report.reason}</p>
 <p>{report.blocks.length} volumes · {report.cadFaces.length} CAD faces</p>
 <div className="max-h-36 overflow-y-auto">{report.blocks.map(b=><p key={b.tag}>Volume {b.tag}: {b.faceTags.length} faces / {b.vertices} corners · {b.kind??"partition required"}</p>)}</div>
 {report.mesh&&<p>{report.mesh.cells.filter(c=>c.kind==="hex20").length} Hex20R / {report.mesh.cells.filter(c=>c.kind==="wedge15").length} Wedge15 · {Object.keys(report.mesh.boundaryByCadFace).length} bound CAD faces</p>}
 <button className="w-full bg-slate-800 p-1" onClick={download}>Download CAD topology receipt</button></>}
 </details>;
}
