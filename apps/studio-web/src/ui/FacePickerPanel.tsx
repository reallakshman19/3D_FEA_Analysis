import {useEffect,useRef,useState} from "react";
import type {Generic3dDocument,SolidKernelPort} from "@g3d/core-contracts";
import type {ViewportPickHit} from "@g3d/viewport-gpu";
import {faceWitnesses,type FaceWitness} from "./faceWitnesses";
export default function FacePickerPanel({doc,nodeId,kernel,onChoose,selected}:{doc:Generic3dDocument;nodeId:string;kernel:SolidKernelPort;onChoose:(hit:ViewportPickHit)=>void;selected:ViewportPickHit|null}){
 const [faces,F]=useState<FaceWitness[]>([]),[err,E]=useState(""),[busy,B]=useState(false);const abort=useRef<AbortController|null>(null);
 const key=JSON.stringify([doc.nodes,doc.workplanes]);
 useEffect(()=>{abort.current?.abort();F([]);E("");B(false);return()=>abort.current?.abort()},[key,nodeId,kernel]);
 const load=async()=>{abort.current?.abort();const a=new AbortController();abort.current=a;F([]);E("");B(true);try{const data=await kernel.evaluateNode(doc,nodeId,a.signal);if(a.signal.aborted)return;const list=faceWitnesses(nodeId,data);F(list);if(!list.length)E("No verified B-Rep face groups. Use visual picking or repair geometry.");}catch(e){if(!a.signal.aborted)E(String(e));}finally{if(!a.signal.aborted)B(false);}};
 const mm=(v:number[])=>v.map(x=>(1000*x).toFixed(2)).join(", "),normal=(v:number[]|undefined)=>v?.map(x=>x.toFixed(2)).join(", ");
 return <details className="rounded border border-slate-700 p-2 text-[11px]"><summary className="font-semibold text-sky-300">Select CAD face by list</summary><p>Pick verified B-Rep faces even when an end ring is too thin, hidden or occluded. Selection highlights the same face and binds its real surface witness.</p>
 <button type="button" onClick={()=>void load()} disabled={busy} className="w-full rounded bg-sky-900 p-1">{busy?"Reading CAD faces…":"Load CAD faces"}</button>
 {err&&<p role="alert">{err}</p>}
 <div className="max-h-64 overflow-y-auto space-y-1">{faces.map(f=><button type="button" key={f.hit.faceId} aria-label={"Select CAD face "+f.hit.faceId} aria-pressed={selected?.nodeId===nodeId&&selected.faceId===f.hit.faceId} onClick={()=>onChoose(f.hit)} className="w-full rounded border border-slate-700 p-1 text-left aria-pressed:bg-sky-800"><b>#{f.hit.faceId} · {f.surface} · {(f.areaM2*1e6).toPrecision(6)} mm²</b><p>Centroid {mm(f.centroid)} mm</p><p>Surface witness {mm(f.hit.worldPoint!)} mm; n {normal(f.hit.worldNormal)}</p></button>)}</div></details>
}
