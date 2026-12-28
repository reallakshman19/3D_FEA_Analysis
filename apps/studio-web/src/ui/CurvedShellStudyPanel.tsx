import {useState} from "react";
import type {FeaStudySpec,Generic3dDocument,ShellWrcLoadSet} from "@g3d/core-contracts";
import type {SphereWrcInput,SphereWrcEvaluation} from "@g3d/core-contracts";
import {readPvSpecFromNode} from "./pvPipingBuilder";
import {buildCurvedFaceActions} from "./pvCurvedFaceActions";

export function CurvedShellStudyPanel({doc,study,onStudyChange,evaluateSphericalWrc}:{doc?:Generic3dDocument;study:FeaStudySpec;onStudyChange:(s:FeaStudySpec)=>void;evaluateSphericalWrc?:(x:SphereWrcInput)=>Promise<SphereWrcEvaluation>}){
 const sh=study.shellNozzleSettings!,node=doc?.nodes[study.targetNodeIds[0]],spec=node?readPvSpecFromNode(node):null;
 const [result,R]=useState<SphereWrcEvaluation|null>(null),[error,E]=useState("");
 const signature=JSON.stringify(sh),[resultSignature,S]=useState("");
 const patch=(partial:Partial<typeof sh>)=>{R(null);E("");const next={...sh,...partial};
   // Previously mapped proxy loads must be deliberately refreshed after edits.
   onStudyChange({...study,shellNozzleSettings:next,loads:study.loads.filter(l=>l.id!=="curved_proxy_wrench")});};
 const calculate=async()=>{try{if(!evaluateSphericalWrc)throw Error("Spherical calculation port unavailable.");R(await evaluateSphericalWrc({shellType:sh.hostShape==="ELLIPSOIDAL_HEAD"?"ELLIPSOIDAL_HEAD":"SPHERE",shellOdM:sh.shellOdM,shellThicknessM:sh.shellThicknessM,corrosionAllowanceM:sh.corrosionAllowanceM,headInsideRadiusM:sh.headEquivalentRadiusM,attachmentKind:sh.attachmentKind==="trunnion"&&sh.trunnionConstruction!=="HOLLOW"?"RIGID":"HOLLOW",attachmentOdM:sh.attachmentOdM,attachmentWallM:sh.attachmentWallM,loads:sh.wrcLoads,designPressurePa:sh.designPressurePa,Kn:sh.Kn,Kb:sh.Kb,coordinate:sh.coordinate}));S(signature);E("");}catch(e){R(null);E(String(e));}};
 return <section className="space-y-2 rounded border border-sky-800 bg-sky-950/20 p-2 text-[11px]">
  <strong>WRC 537 spherical empirical · {sh.hostShape}</strong>
  <div>OD {(sh.shellOdM*1000).toFixed(2)} mm · T {(sh.shellThicknessM*1000).toFixed(2)} mm · Attachment {(sh.attachmentOdM*1000).toFixed(2)} mm</div>
  {sh.hostShape==="ELLIPSOIDAL_HEAD"&&<p>Equivalent inside radius {((sh.headEquivalentRadiusM??0)*1000).toFixed(2)} mm (separate from actual head CAD).</p>}
  <div className="grid grid-cols-3 gap-1.5">{([["P","P radial (N)"],["Vl","V1 meridional (N)"],["Vc","V2 circumferential (N)"],["Mc","M1 (N·m)"],["Ml","M2 (N·m)"],["Mt","MT (N·m)"]] as const).map(([key,label])=><label key={key}>{label}<input aria-label={label} type="number" value={sh.wrcLoads[key]} onChange={e=>patch({wrcLoads:{...sh.wrcLoads,[key as keyof ShellWrcLoadSet]:Number(e.target.value)}})} className="w-full rounded bg-slate-950 p-1"/></label>)}</div>
  <div className="grid grid-cols-3 gap-1">{([["designPressurePa","Design P (MPa)",1e6,0],["Kn","Kn",1,1],["Kb","Kb",1,1]] as const).map(([key,label,factor,fallback])=><label key={key}>{label}<input aria-label={label} type="number" value={(sh[key]??fallback)/factor} onChange={e=>patch({[key]:Number(e.target.value)*factor})} className="w-full rounded bg-slate-950 p-1"/></label>)}</div>
  <button type="button" onClick={calculate} className="w-full rounded bg-sky-800 py-1">Calculate spherical WRC</button>
  {node&&spec&&<button type="button" onClick={()=>{try{if((sh.designPressurePa??0)>0)throw Error("Physical curved-shell pressure mapping is not yet qualified. Set physical conditions explicitly; empirical membrane remains available.");const a=buildCurvedFaceActions(node.id,spec,sh.wrcLoads,node.transform);onStudyChange({...study,constraints:[...study.constraints.filter(c=>c.id!=="curved_proxy_support_rim"),...a.constraints],loads:[...study.loads.filter(l=>l.id!=="curved_proxy_wrench"),...a.loads]});E("");}catch(e){E(String(e));}}} className="w-full rounded bg-slate-700 py-1">Apply explicit physical rim support and wrench</button>}
  <p className="text-amber-300">Empirical spherical method; cylindrical polar FE is not applicable. Physical rim support is a user-selected proxy (no source support witness). Local V1 is meridional, V2 circumferential; M1 about circumference, M2 about negative meridian, MT radial.</p>
  {error&&<p role="alert" className="text-rose-300">{error}</p>}
  {result&&resultSignature===signature&&<div><strong>{result.tier}: {result.governing.location} {result.governing.stressIntensityMpa.toFixed(3)} MPa</strong><p className="font-mono text-sky-200">U={result.U?.toFixed(4)} {result.gamma!=null?"Nozzle γ="+result.gamma.toFixed(3)+" τ="+result.tau?.toFixed(3):"Rigid chart SR-2/SR-3"}</p><table className="w-full text-right font-mono"><thead><tr><th>Point</th><th>Radial</th><th>Tang.</th><th>Shear</th><th>SI</th></tr></thead><tbody>{result.rows.map(p=><tr key={p.location}><td>{p.location}</td><td>{p.radialMpa.toFixed(2)}</td><td>{p.tangentialMpa.toFixed(2)}</td><td>{p.shearMpa.toFixed(2)}</td><td>{p.stressIntensityMpa.toFixed(2)}</td></tr>)}</tbody></table>{result.notes.map(n=><p key={n}>{n}</p>)}</div>}
 </section>;
}
