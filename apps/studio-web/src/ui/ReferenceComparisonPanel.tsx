import {useRef,useState} from "react";
import {compareNativeReference,type ReferenceComparison} from "@g3d/core-contracts";

export default function ReferenceComparisonPanel(){
 const [reference,setReference]=useState<unknown>(null),[candidate,setCandidate]=useState<unknown>(null);
 const [hash,setHash]=useState<string|undefined>(),[tol,setTol]=useState(""),[result,setResult]=useState<ReferenceComparison|null>(null),[error,setError]=useState("");
 const referenceRead=useRef(0),candidateRead=useRef(0);
 async function read(file:File|undefined,isReference:boolean){
  const epoch=isReference?referenceRead:candidateRead,sequence=++epoch.current;
  if(isReference){setReference(null);setHash(undefined);}else setCandidate(null);
  setResult(null);setError("");
  if(!file)return;
  try{const bytes=await file.arrayBuffer(),parsed:unknown=JSON.parse(new TextDecoder().decode(bytes));
   if(sequence!==epoch.current)return;
   if(isReference){
    let digest:string|undefined;
    if(globalThis.crypto?.subtle){
     try{const d=await crypto.subtle.digest("SHA-256",bytes);digest=Array.from(new Uint8Array(d),v=>v.toString(16).padStart(2,"0")).join("");}catch{/* Compare without a hash if hashing is unavailable. */}
    }
    if(sequence!==epoch.current)return;
    setHash(digest);setReference(parsed);if(!digest)setError("SHA-256 unavailable; the comparison can proceed with unverified reference bytes.");
   }else setCandidate(parsed);
  }catch(e){if(sequence===epoch.current)setError(String(e));}
 }
 function compare(){setError("");setResult(null);
  try{if(!tol.trim())throw Error("Enter a comparison tolerance.");setResult(compareNativeReference(reference,candidate,{tolerancePct:Number(tol),referenceSha256:hash}));}catch(e){setError(String(e));}
 }
 function download(){if(!result)return;const url=URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download="reference-comparison.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),0);
 }
 return <section className="space-y-2 rounded-md border border-slate-700 p-2 text-xs">
  <p className="text-slate-300">Compare an actual candidate receipt with the pinned CalculiX 2.21 summary. This is not solver qualification.</p>
  <label className="block">Reference summary JSON<input className="block w-full" type="file" accept=".json,application/json" onChange={e=>void read(e.target.files?.[0],true)}/></label>
  <label className="block">Candidate receipt JSON<input className="block w-full" type="file" accept=".json,application/json" onChange={e=>void read(e.target.files?.[0],false)}/></label>
  <label className="block">Tolerance (%)<input className="ml-2 w-20 rounded border border-slate-700 bg-slate-950 p-1" type="number" min="0" max="100" value={tol} onChange={e=>{setTol(e.target.value);setResult(null);}}/></label>
  <button className="rounded border border-sky-700 px-2 py-1" onClick={compare}>Compare native quantities</button>
  {error&&<p role="alert" className="text-amber-300">{error}</p>}
  {result&&<>
   <p className="break-all text-slate-400">Candidate {result.candidateSha} · {result.route}</p>
   <p className="break-all text-slate-400">Reference SHA-256: {result.referenceSha256??"not supplied"}</p>
   <div className="grid grid-cols-2 gap-1">{Object.entries(result.counts).map(([k,v])=><span key={k}>{k}: {v}</span>)}</div>
   <p>Within tolerance among comparable: {result.withinComparablePct===null?"not evaluated":result.withinComparablePct.toFixed(1)+"%"}</p>
   <p>Numerical coverage: {result.counts.WITHIN+result.counts.DIFFERENCE}/{result.rows.length} ({result.numericalCoveragePct.toFixed(1)}%) · Within tolerance across all quantities: {result.withinInventoryPct.toFixed(1)}%</p>
   <p role="status" className={result.allInventoryWithinTolerance?"text-emerald-300":"text-amber-300"}>{result.allInventoryWithinTolerance?`All ${result.rows.length} quantities within ${result.tolerancePct}% comparison tolerance.`:`Not all ${result.rows.length} quantities within ${result.tolerancePct}% comparison tolerance.`}</p>
   {result.unexpectedCandidateRows.length>0&&<p className="text-amber-300">Unexpected rows: {result.unexpectedCandidateRows.join(", ")}</p>}
   <div className="max-h-64 overflow-auto">{result.rows.map(r=><details key={r.caseId+"/"+r.rowId} className="border-b border-slate-800 py-1">
    <summary className={r.status==="WITHIN"?"text-emerald-300":r.status==="DIFFERENCE"?"text-amber-300":"text-slate-400"}>{r.caseId} / {r.rowId}: {r.status}</summary>
    <p>Reference: {r.value??"—"} {r.unit} · Candidate: {r.candidateValue??"—"} {r.candidateUnit??""} · Error: {r.errorPct===null?"—":r.errorPct.toFixed(2)+"%"}</p>
    <p>{r.reason}</p><p>{r.basis}</p><p>Last mesh change: {r.meshChangePct===null?"not measured":r.meshChangePct.toFixed(2)+"%"}</p><p>{r.qualityNote}</p>
   </details>)}</div>
   <button className="rounded border border-slate-600 px-2 py-1" onClick={download}>Download comparison JSON</button>
  </>}
 </section>;
}
