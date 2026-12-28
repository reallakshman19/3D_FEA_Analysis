import {useState} from "react";
import {shellSectionTensors,type FeaResultPayload,type VolumeMeshPayload} from "@g3d/core-contracts";
import type {PinnedFeaProbe} from "@g3d/viewport-gpu";
/** Signed local shell membrane/bending tensors at a real picked triangle,
 * not a volumetric ASME classification or stress-category compliance check. */
export function ShellSectionPanel({mesh,result,pins,pinMode,onToggle}:{mesh:VolumeMeshPayload;result:FeaResultPayload;pins:readonly PinnedFeaProbe[];pinMode:boolean;onToggle:(v:boolean)=>void}){
 const [selected,S]=useState("");const pin=pins.find(p=>p.id===selected)??pins[0];
 const n=pin?Array.from(mesh.boundaryTriIndices.slice(3*pin.boundaryTriIndex,3*pin.boundaryTriIndex+3)):[];
 const section=pin&&n.length===3&&result.shellStressLayers?shellSectionTensors(result.shellStressLayers,n,pin.barycentric):null;
 const t=pin?(mesh.shellMeta?.elementThicknessesM?.[pin.elementId]??mesh.shellMeta?.defaultThicknessM):null;
 const csv=()=>{if(!section||!pin)return;const body=["surface,xx_MPa,yy_MPa,zz_MPa,xy_MPa,yz_MPa,zx_MPa",...Object.entries(section).map(([k,v])=>[k,...v.map(x=>x/1e6)].join(","))].join("\n");const url=URL.createObjectURL(new Blob([body],{type:"text/csv"})),a=document.createElement("a");a.href=url;a.download="shell-section-tensors.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 return <section className="space-y-1 rounded border border-sky-800 p-2">
 <b>Shell surface stress linearization</b><p className="text-amber-300">Signed TOP/BOTTOM recovered tensors, membrane=(TOP+BOTTOM)/2; bending=(TOP−BOTTOM)/2. Shell normal defines positive TOP. Not a solid SCL or automatic ASME stress category judgment.</p>
 <button type="button" className="rounded bg-sky-800 p-1" onClick={()=>onToggle(!pinMode)}>{pinMode?"Disable pick":"Pick section on shell"}</button>
 {pins.length>0&&<label>Section probe<select className="w-full bg-slate-950" value={pin?.id??""} onChange={e=>S(e.target.value)}>{pins.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</select></label>}
 {section&&pin&&<><p>Triangle {pin.boundaryTriIndex}; wall {t!==null&&t!==undefined?(t*1000).toFixed(3):"unknown"} mm; components in global axes, MPa.</p><div className="overflow-x-auto"><table className="w-full text-right"><thead><tr>{["Tensor","xx","yy","zz","xy","yz","zx"].map(k=><th key={k}>{k}</th>)}</tr></thead><tbody>{Object.entries(section).map(([k,v])=><tr key={k}><th>{k}</th>{v.map((x,i)=><td key={i}>{(x/1e6).toFixed(3)}</td>)}</tr>)}</tbody></table></div><button className="rounded bg-sky-800 p-1" onClick={csv}>Export signed section CSV</button></>}
 </section>;
}
