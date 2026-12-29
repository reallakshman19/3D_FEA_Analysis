import {useState} from "react";
import type {BondedExport,BondedOptions,Generic3dDocument,QuadraticSolvePort,Vec3} from "@g3d/core-contracts";
import {QuadraticSolveControls} from "./QuadraticSolveControls";
export function BondedCutPanel({doc,build,solve,busy}:{doc:Generic3dDocument;build:(doc:Generic3dDocument,o:BondedOptions)=>Promise<BondedExport>;solve:QuadraticSolvePort;busy:boolean}){
 const boxes=doc.rootNodeIds.filter(id=>{const n=doc.nodes[id];return n?.type==="primitive"&&n.op.kind==="box";});
 const [exportStatus,S]=useState(""),[exporting,X]=useState(false);
 const [left,L]=useState(""),[right,R]=useState(""),[master,M]=useState<"left"|"right">("left"),[patch,P]=useState(false);
 const [dims,D]=useState([2,2,2,4]),[force,F]=useState<Vec3>([1000,0,0]),[moment,T]=useState<Vec3>([0,0,0]);
 const leftId=left||boxes[0]||"",rightId=right||boxes.find(id=>id!==leftId)||"";
 const options:BondedOptions={leftId,rightId,master,patch,leftAxial:dims[0],rightAxial:dims[1],leftTransverse:dims[2],rightTransverse:dims[3],forceN:force,momentNm:moment};
 const select=(label:string,value:string,set:(x:string)=>void)=><label>{label}<select aria-label={label} value={value} onChange={e=>set(e.target.value)} className="w-full bg-slate-950"><option value="">Select a CAD box</option>{boxes.map(id=><option key={id} value={id}>{doc.nodes[id].name} · X {doc.nodes[id].transform.position[0].toPrecision(4)} m</option>)}</select></label>;
 const vector=(label:string,v:Vec3,set:(x:Vec3)=>void)=><div className="grid grid-cols-3 gap-1">{v.map((a,k)=><label key={k}>{label} {"XYZ"[k]}<input aria-label={label+" "+"XYZ"[k]} type="number" value={a} onChange={e=>set(v.map((x,i)=>i===k?+e.target.value:x) as Vec3)} className="w-full bg-slate-950"/></label>)}</div>;
 // Do not mount an inapplicable solver or duplicate active calculation controls.
 if(boxes.length<2)return null;
 return <details className="rounded border border-sky-800 p-2 text-[11px]"><summary className="font-semibold text-sky-300">Bonded beam cut · two solid bodies</summary>
 <p>Explicit linear-elastic Hex20R perfect bond on coincident planar X faces, with nested independent mesh divisions (slave must subdivide master). Left end clamped. Six signed global resultants applied to right end. One-way beam cut traction only; not coupled beam stiffness, contact or weld capacity.</p>
 {select("Left clamped CAD body",leftId,L)}{select("Right loaded CAD body",rightId,R)}
 <label>Interface interpolation master<select aria-label="Bond master" className="w-full bg-slate-950" value={master} onChange={e=>M(e.target.value as typeof master)}><option value="left">Left</option><option value="right">Right</option></select></label>
 <div className="grid grid-cols-2 gap-1">{["Left axial divisions","Right axial divisions","Left transverse divisions","Right transverse divisions"].map((label,k)=><label key={label}>{label}<input aria-label={label} type="number" min={1} max={8} value={dims[k]} onChange={e=>D(dims.map((v,i)=>i===k?+e.target.value:v))} className="w-full bg-slate-950"/></label>)}</div>
 {vector("Cut force (N)",force,F)}{vector("Cut moment (Nm)",moment,T)}
 <label className="block"><input type="checkbox" checked={patch} onChange={e=>P(e.target.checked)}/> Mathematical axial patch (explicit ν = 0 override; no grade/design claim)</label>
 <p>Material E and ν from each CAD body unless the explicit reference patch is selected. Gap or overlap is refused, not snapped. Mesh ownership and all input values are retained in saved receipt.</p>
 <button disabled={busy||exporting||!leftId||!rightId} className="w-full bg-slate-700 p-1" onClick={async()=>{X(true);S("");try{const e=await build(doc,options);const url=URL.createObjectURL(new Blob([e.deck],{type:"text/plain"})),a=document.createElement("a");a.href=url;a.download="bonded-cut.inp";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);S("Exported actual CAD-derived bonded deck; not solved.");}catch(err){S(String(err));}finally{X(false);}}}>Export bonded CalculiX deck</button><p role="status">{exportStatus}</p>
 <QuadraticSolveControls identity={JSON.stringify([doc.nodes,doc.materials,doc.rootNodeIds,options])} build={()=>build(doc,options)} solve={solve} busy={busy||!leftId||!rightId}/>
 </details>;
}
