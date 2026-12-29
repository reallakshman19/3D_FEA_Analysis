import type {QuadraticRuntimeMode,QuadraticRuntimeResult} from "@g3d/core-contracts";
type Request={deck:string;mode:QuadraticRuntimeMode;manifestUrl:string};
type Variant={module:string;wasm:string;sha256:string;bytes:number;memoryLimitBytes?:number|null};
const sha=async(b:ArrayBuffer)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),v=>v.toString(16).padStart(2,"0")).join("");
const stage=(s:string)=>self.postMessage({stage:s});
self.onmessage=async(ev:MessageEvent<Request>)=>{
 try{
  const {deck,mode,manifestUrl}=ev.data;
  if(!["auto","st","mt"].includes(mode)||deck.length>24*1024*1024)throw Error("Invalid bounded quadratic request.");
  const isolated=globalThis.crossOriginIsolated&&typeof SharedArrayBuffer!=="undefined",runtime=mode==="auto"?(isolated?"mt":"st"):mode;
  if(runtime==="mt"&&!isolated)throw Error("Multi-thread runtime requires COOP/COEP; select single-thread.");
  stage("Loading and verifying "+runtime.toUpperCase()+" WASM");
  const response=await fetch(manifestUrl,{cache:"no-store"});if(!response.ok)throw Error("Quadratic runtime not built; run build:quadratic-wasm before Vite.");
  const manifest=await response.json();if(manifest.schema!=="g3d-quadratic-runtime/1")throw Error("Quadratic runtime manifest unavailable or invalid.");
  const v=manifest.variants?.[runtime] as Variant;
  const pattern=new RegExp("^"+runtime+"-[a-f0-9]{16}/quadratic_kernel(?:_bg\\.wasm|\\.js)$");
  if(!v||!pattern.test(v.module)||!pattern.test(v.wasm)||! /^[a-f0-9]{64}$/.test(v.sha256)||v.bytes>16*1024*1024||v.bytes<1000||v.module.split("/")[0]!==v.wasm.split("/")[0]||!v.module.startsWith(runtime+"-"+v.sha256.slice(0,16)))throw Error("Invalid content-addressed WASM descriptor.");
  const url=new URL(v.module,manifestUrl),wasmUrl=new URL(v.wasm,manifestUrl);
  if(url.origin!==self.location.origin||wasmUrl.origin!==self.location.origin)throw Error("Cross-origin runtime is not permitted.");
  const wasm=await fetch(wasmUrl);if(!wasm.ok)throw Error("WASM asset missing.");const bytes=await wasm.arrayBuffer();
  const digest=await sha(bytes);if(bytes.byteLength!==v.bytes||digest!==v.sha256)throw Error("WASM asset hash mismatch.");
  const mod=await import(/* @vite-ignore */url.href);const initialized=await mod.default({module_or_path:bytes});
  const shared=typeof SharedArrayBuffer!=="undefined"&&initialized.memory?.buffer instanceof SharedArrayBuffer;
  if(shared!==(runtime==="mt"))throw Error("Loaded WASM memory does not match requested threading mode.");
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
