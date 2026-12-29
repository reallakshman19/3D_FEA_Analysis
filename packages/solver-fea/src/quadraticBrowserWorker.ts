import type {QuadraticRuntimeMode,QuadraticRuntimeResult} from "@g3d/core-contracts";
type Request={deck:string;mode:QuadraticRuntimeMode;manifestUrl:string};
import {loadVerifiedRuntime,runtimeSha as sha} from "./verifiedRuntime";
const stage=(s:string)=>self.postMessage({stage:s});
self.onmessage=async(ev:MessageEvent<Request>)=>{
 try{
  const {deck,mode,manifestUrl}=ev.data;
  if(!["auto","st","mt"].includes(mode)||deck.length>24*1024*1024)throw Error("Invalid bounded quadratic request.");
  const isolated=globalThis.crossOriginIsolated&&typeof SharedArrayBuffer!=="undefined",runtime=mode==="auto"?(isolated?"mt":"st"):mode;
  if(runtime==="mt"&&!isolated)throw Error("Multi-thread runtime requires COOP/COEP; select single-thread.");
  stage("Loading and verifying "+runtime.toUpperCase()+" WASM");
  const {mod,initialized,digest,variant:v}=await loadVerifiedRuntime(manifestUrl,runtime);
  let threads=1;
  if(runtime==="mt"){threads=Math.max(2,Math.min(navigator.hardwareConcurrency||2,8));if(typeof mod.initThreadPool!=="function")throw Error("Thread pool export absent.");await mod.initThreadPool(threads);}
  if(typeof mod.run_quadratic_cad_wasm!=="function")throw Error("Fresh quadratic Rust entry point missing.");
  const deckSha256=await sha(new TextEncoder().encode(deck).buffer),t0=performance.now();stage("Solving physical quadratic system · "+threads+" thread(s)");
  const h=mod.run_quadratic_cad_wasm(deck,threads);
  try{
   const result:QuadraticRuntimeResult={summary:h.summary(),runtime,wasmSha256:digest,deckSha256,solveTimeMs:performance.now()-t0,
    displacements:h.take_displacements(),internalForces:h.take_internal_forces(),appliedForces:h.take_applied_forces(),fixedDofs:h.take_fixed_dofs(),gauss:h.take_gauss(),gaussOffsets:h.take_gauss_offsets(),elementIds:h.take_element_ids()};
   result.linearMemoryBytes=initialized.memory.buffer.byteLength;result.memoryLimitBytes=v.memoryLimitBytes??null;
   if(result.summary.threads!==threads)throw Error("Actual kernel thread count disagrees.");
   (self as unknown as {postMessage:(m:unknown,t:Transferable[])=>void}).postMessage({result},[result.displacements.buffer,result.internalForces.buffer,result.appliedForces.buffer,result.fixedDofs.buffer,result.gauss.buffer,result.gaussOffsets.buffer,result.elementIds.buffer] as ArrayBuffer[]);
  }finally{h.free();}
 }catch(e){self.postMessage({error:String(e)});}
};
