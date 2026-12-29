import {useEffect,useMemo,useRef,useState} from "react";
import {engineeringSha,quadraticBenchmarkQuantities,quadraticArrayKeys,validateQuadraticResult,type QuadraticExport,type QuadraticRuntimeMode,type QuadraticRuntimeResult,type QuadraticSolvePort} from "@g3d/core-contracts";
import {QuadraticResultOverlay} from "./QuadraticResultOverlay";
type Outcome={exported:QuadraticExport;result:QuadraticRuntimeResult;historical:boolean};
const serialize=(r:QuadraticRuntimeResult)=>({...r,...Object.fromEntries(quadraticArrayKeys.map(k=>[k,Array.from(r[k])]))});
async function dataHash(data:unknown){const s=await engineeringSha(data);if(!s)throw Error("Secure digest unavailable.");return s;}
async function deckHash(deck:string){return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(deck))),x=>x.toString(16).padStart(2,"0")).join("");}
export function QuadraticSolveControls({identity,build,solve,busy}:{identity:string;build:()=>Promise<QuadraticExport>;solve:QuadraticSolvePort;busy:boolean}){
 const [mode,M]=useState<QuadraticRuntimeMode>("auto"),[status,S]=useState(""),[out,O]=useState<Outcome|null>(null),[running,R]=useState(false),[elapsed,T]=useState(0);
 const benchmark=useMemo(()=>{if(!out)return null;try{return quadraticBenchmarkQuantities(out.exported,out.result);}catch(e){return {basis:"Source quantity recovery NOT VERIFIED: "+String(e),quantities:[]};}},[out]);
 const task=useRef<AbortController|null>(null),current=useRef(identity);current.current=identity;
 useEffect(()=>{if(!running)return;const t=performance.now();T(0);const id=setInterval(()=>T(performance.now()-t),250);return()=>clearInterval(id);},[running]);
 useEffect(()=>{task.current?.abort();task.current=null;O(null);R(false);S("");return()=>task.current?.abort();},[identity]);
 const start=async()=>{if(task.current)return;if(mode==="mt"&&!globalThis.crossOriginIsolated){O(null);S("Multi-thread runtime requires COOP/COEP; select single-thread.");return;}const key=identity,c=new AbortController();task.current=c;R(true);O(null);S("Checking actual CAD geometry and generating mesh…");
  try{const exported=await build();if(c.signal.aborted||current.current!==key)throw Error("Quadratic solve cancelled or stale geometry.");
   const result=await solve(exported.deck,mode,c.signal,stage=>{if(task.current===c)S(stage);});
   if(c.signal.aborted||current.current!==key)throw Error("Quadratic solve cancelled or stale geometry.");
   validateQuadraticResult(result,exported.receipt.mesh);if(await deckHash(exported.deck)!==result.deckSha256)throw Error("Solved deck identity mismatch.");
   if(c.signal.aborted||current.current!==key)return;O({exported,result,historical:false});S("Quadratic WASM solve complete");
  }catch(e){if(task.current===c)S(String(e));}finally{if(task.current===c){task.current=null;R(false);}}
 };
 const save=async()=>{if(!out)return;try{const payload={schema:"g3d-quadratic-browser-result/1",exported:out.exported,result:serialize(out.result)},hash=await dataHash(payload);
  const blob=new Blob([JSON.stringify({payload,sha256:hash})],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="quadratic-browser-result.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }catch(e){S(String(e));}};
 const reopen=async(file:File)=>{try{if(file.size>64*1024*1024)throw Error("Result receipt exceeds 64 MiB limit.");const d=JSON.parse(await file.text()),p=d.payload;if(p?.schema!=="g3d-quadratic-browser-result/1"||await dataHash(p)!==d.sha256)throw Error("Result receipt SHA-256 mismatch.");
  const r=p.result;for(const k of quadraticArrayKeys){if(!Array.isArray(r[k])||!r[k].every(Number.isFinite))throw Error("Invalid result array");if(k==="fixedDofs"||k==="gaussOffsets"||k==="elementIds"){if(!r[k].every((v:number)=>Number.isInteger(v)&&v>=0&&v<=0xffffffff))throw Error("Invalid unsigned ID.");r[k]=Uint32Array.from(r[k]);}else r[k]=Float64Array.from(r[k]);}
  validateQuadraticResult(r,p.exported.receipt.mesh);if(await deckHash(p.exported.deck)!==r.deckSha256||await dataHash(p.exported.receipt.mesh)!==p.exported.receipt.meshSha256)throw Error("Deck or mesh identity mismatch.");O({exported:p.exported,result:r,historical:true});S("Historical quadratic receipt reopened; not applied to current model.");
 }catch(e){S(String(e));}};
 return <section className="mt-2 space-y-1 border-t border-sky-800 pt-2"><label>Browser solver runtime<select aria-label="Quadratic browser runtime" className="w-full bg-slate-950" disabled={running} value={mode} onChange={e=>M(e.target.value as QuadraticRuntimeMode)}><option value="auto">Auto (isolated MT / otherwise ST)</option><option value="st">Single-thread WASM</option><option value="mt">Multi-thread WASM (requires isolation)</option></select></label>
 <button disabled={busy||running} onClick={()=>void start()} className="w-full bg-sky-700 p-1 disabled:opacity-40">Solve quadratic in browser</button>
 {running&&<button onClick={()=>{task.current?.abort();S("Quadratic solve cancelled.");}} className="w-full bg-red-800 p-1">Cancel quadratic solve</button>}<p role="status">{status}{running?` · ${(elapsed/1000).toFixed(1)} s elapsed`:""}</p>
 <label>Reopen quadratic result (read only)<input type="file" aria-label="Reopen quadratic result" accept=".json" disabled={running} onChange={e=>{const f=e.target.files?.[0];if(f)void reopen(f);e.target.value="";}}/></label>
 {out&&<><p>{out.historical?"Historical receipt":"Current result"} · {out.result.runtime.toUpperCase()} {out.result.summary.threads} thread(s) · {out.result.summary.nodes} nodes / {out.result.summary.elements} cells · residual {out.result.summary.residual.toExponential(3)} · sampled min J {out.result.summary.min_sampled_jacobian.toExponential(3)} · {out.result.solveTimeMs.toFixed(0)} ms{out.result.linearMemoryBytes!==undefined?` · linear memory ${(out.result.linearMemoryBytes/1048576).toFixed(1)} MiB`:""}</p><p>Kernel SHA: {out.result.wasmSha256.slice(0,16)}… · deck SHA: {out.result.deckSha256.slice(0,16)}…</p><button className="w-full bg-slate-700 p-1" onClick={()=>void save()}>Save quadratic result receipt</button>{benchmark&&<div className="rounded border border-slate-700 p-1"><p className="font-semibold">{benchmark.basis}</p>{benchmark.quantities.map(q=><div key={q.label} aria-label={"Quadratic quantity "+q.label}>{q.label}: {q.value.toPrecision(6)} {q.unit} · {q.reference===null?"reference NOT VERIFIED":`reference ${q.reference.toPrecision(6)} · ${q.errorPct===null?"absolute difference "+Math.abs(q.value-q.reference).toExponential(3)+" "+q.unit:"deviation "+q.errorPct.toFixed(3)+"%"}`}</div>)}<p>Numerical comparison only, not a design acceptance.</p></div>}<QuadraticResultOverlay mesh={out.exported.receipt.mesh} result={out.result}/></>}
 </section>;
}
