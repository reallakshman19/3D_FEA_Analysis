import {Fragment,useState} from "react";
import {attachmentGeometryKey,type SolidNode,type FeaStudySpec,type FeaResultPayload,type Generic3dDocument,type TrunnionHotspotLoad,type TrunnionHotspotResult} from "@g3d/core-contracts";
import {ShoeBaseMotionTable,ShoeLoadFields,completeShoeLoads,shoeLoadForm} from "./ShoeLoadFields";
import {ShoeEndPull,ShoeServiceFields,serviceOf,shoeService} from "./ShoeServiceFields";
import {withoutAutoMesh} from "./shoeStressMesh";
import {withTrunnionMesh} from "./trunnionStressMesh";
import {hotspotSetup,trunnionLoadSetup} from "./trunnionSetup";
import TrunnionMeshCheck from "./TrunnionMeshCheck";
const PLACES:Record<string,string>={A:"along pipe, −x side",B:"along pipe, +x side",C:"around pipe, +z side",D:"around pipe, −z side"};
/** Readings beyond the outer edge of the pad start with an E. */
const atPadEdge=(location:string)=>location.length===3;
export const toePlaceLabel=(location:string)=>`${PLACES[location.at(-2)!]}, ${location.at(-1)==="u"?"outside":"bore"}`;
export function ToeTable({result}:{result:TrunnionHotspotResult}){
 const all=result.load==="COMBINED",firstEdge=result.rows.findIndex(q=>atPadEdge(q.location)),top=all?result.rows.reduce<TrunnionHotspotResult["rows"][number]|null>((a,q)=>q.hotSpotMpa!==null&&(a===null||Math.abs(q.hotSpotMpa)>Math.abs(a.hotSpotMpa!))?q:a,null):null;
 return <><table className="w-full"><thead><tr><th>Point</th><th>0.4t MPa</th><th>1.0t MPa</th><th>Toe MPa</th></tr></thead><tbody>{result.rows.map((q,i)=><Fragment key={q.location}>{firstEdge>0&&(i===0||i===firstEdge)&&<tr><th colSpan={4} className="text-left text-sky-300 pt-1">{i?"Beyond the outer edge of the pad":"At the trunnion weld"}</th></tr>}<tr className={q===top?"text-amber-200":""}><td title={toePlaceLabel(q.location)}>{q.location}{all&&<span className="text-slate-400"> {toePlaceLabel(q.location)}</span>}</td>{q.samples.map((s,i)=><td key={i} title={s?`${s.pointM.join(", ")} m; gap ${(s.surfaceGapM*1000).toFixed(3)} mm`:"Station not recovered"}>{s?.stressMpa.toFixed(all?2:5)??"Held"}</td>)}<td>{q.hotSpotMpa?.toFixed(all?2:5)??"Held"}</td></tr></Fragment>)}</tbody></table>
  {top&&<p>Largest toe stress: <b>{top.hotSpotMpa!.toFixed(1)} MPa</b>, {firstEdge>0?atPadEdge(top.location)?"at the pad edge, ":"at the trunnion weld, ":""}{toePlaceLabel(top.location)}.</p>}</>;
}
export default function TrunnionHotspotPanel({node,doc,study,result,onChange}:{node:SolidNode;doc:Generic3dDocument;study:FeaStudySpec;result?:FeaResultPayload|null;onChange:(s:FeaStudySpec)=>void}){
 const set=study.trunnionHotspot,applied=set?.load==="COMBINED"?set:undefined,height=Number(node.metadata?.pvNozzleHeightM),padded=Number(node.metadata?.pvPadUnrolledWidthM)>0;
 const [load,L]=useState<TrunnionHotspotLoad>(set?.load??"COMBINED"),[m,M]=useState(set&&!applied?set.magnitude:1000),[err,E]=useState("");
 const [form,F]=useState(()=>shoeLoadForm(applied&&{geometryKey:applied.geometryKey,direction:"combined",forceN:applied.magnitude,loads:applied.loads},attachmentGeometryKey(node),height)),[service,S]=useState(()=>serviceOf(applied));
 const material="materialId" in node?doc.materials[node.materialId]?.engineering:undefined,r=result?.trunnionHotspotResult,solved=r&&r.key===JSON.stringify(set)?r:undefined;
 const apply=()=>{try{
  if(!material)throw Error("Select engineering material");const {youngsModulusPa:e,poissonsRatio:nu}=material,loads=completeShoeLoads(form,height);
  if(load==="COMBINED"&&!loads)throw Error("Enter a number for every trunnion load, and a force height above the pipe.");
  const setup=load==="COMBINED"?trunnionLoadSetup(node,loads!,shoeService(service,node,material),e,nu):hotspotSetup(node,load,m,e,nu);
  onChange(withTrunnionMesh(node,{...study,...setup,analysisType:"linear_static",branchFlex:undefined,harmonicCylinder:undefined,bucklingCylinder:undefined,radialThermal:undefined,bearingStudy:undefined,shoeStudy:undefined,meshSettings:{...study.meshSettings,useWrcPolarBenchmark:false}}));E("");
 }catch(e){E(String(e))}};
 const save=()=>{const blob=new Blob([JSON.stringify({schema:"trunnion-signed-station/1",authority:"provisional physical/source shell comparison; no weld qualification",study:set,result:solved},null,2)],{type:"application/json"}),u=URL.createObjectURL(blob),a=document.createElement("a");a.href=u;a.download="trunnion-signed-stations.json";a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);};
 return <details className="rounded border border-sky-800 p-2 text-[11px] space-y-1" open={Boolean(set)}><summary className="text-sky-300 font-semibold">Trunnion loads and toe stress · IIW</summary><p>Signed stress across the weld toe from readings at 0.4t and 1.0t beyond it. Provisional: no weld bead, fatigue or code check.</p>{study.meshSettings.useWrcPolarBenchmark&&<p className="text-amber-300">Apply the load first to leave the polar screening route and unlock explicit mesh settings.</p>}
 <label className="block">Trunnion source load<select value={load} className="w-full bg-slate-950" onChange={e=>L(e.target.value as TrunnionHotspotLoad)}><option value="COMBINED">Real loads together, with pressure if wanted</option><option value="FA">Single source load: FA axial</option><option value="ML">Single source load: ML longitudinal moment</option><option value="MC">Single source load: MC circumferential moment</option></select></label>
 {load==="COMBINED"?<><p>Both pipe ends are held and the trunnion end is rigid. Forces act on the trunnion axis.</p><ShoeLoadFields part="trunnion" end="trunnion end" form={form} shoeHeightM={height} onChange={F}/><ShoeServiceFields node={node} value={service} onChange={S} keeps={padded?"Trunnion and pad":"The trunnion walls"} form="equipment form"/></>
  :<label className="block">Source magnitude ({load==="FA"?"N":"N·m"})<input type="number" className="w-full bg-slate-950" value={m} onChange={e=>M(Number(e.target.value))}/></label>}
 <button type="button" className="w-full rounded bg-sky-800 p-1" onClick={apply}>{load==="COMBINED"?"Apply trunnion loads":"Apply signed hot-spot source load"}</button>
 {err&&<p role="alert" className="text-red-300">{err}</p>}
 {set?.pressure&&padded&&study.meshSettings.formulation==="shell_5dof"&&<p role="alert" className="text-red-300">With a pad, pressure needs 3D Solid Tet10. Change the element type, or apply the loads without the pressure.</p>}
 {set&&<TrunnionMeshCheck node={node} study={study} onChange={onChange}/>}
 {set&&<button type="button" className="text-amber-300" onClick={()=>onChange({...study,trunnionHotspot:undefined,constraints:[],loads:[],meshSettings:withoutAutoMesh(study.meshSettings)})}>Clear hot spot study</button>}
 {solved&&<div className="space-y-1"><p>Provisional {solved.method}{solved.load==="COMBINED"?"":` · source ${solved.load}`}</p><button type="button" className="w-full rounded bg-slate-800 p-1" onClick={save}>Export trunnion signed stations (.JSON)</button><ToeTable result={solved}/>
  {solved.load==="COMBINED"&&<p className="text-amber-300">{!padded?"Only stress across the toe of the trunnion weld is read.":solved.rows.length>8?"Stress is read across the toe of the trunnion weld and across the outer edge of the pad, where t is the pipe wall alone. The pad is modelled as fully joined to the pipe, without its weld.":"Only stress across the toe of the trunnion weld is read. The outer edge of the pad is not, and it can govern: use 3D Solid Tet10 to read it."}{set?.loads?.MT?" The twist MT shears the weld and gives no stress across it, so it does not appear here either.":""}{set?.pressure&&" The hoop stress from pressure runs along the weld at A and B, so it does not appear there."}</p>}
  <ShoeEndPull study={set} solved={solved} node={node}/>{solved.tip&&<ShoeBaseMotionTable base={solved.tip} end="Trunnion end"/>}</div>}</details>;
}
