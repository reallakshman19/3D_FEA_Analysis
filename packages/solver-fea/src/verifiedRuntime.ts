type RuntimeVariant={module:string;wasm:string;sha256:string;bytes:number;memoryLimitBytes?:number|null};
declare const __G3D_SOURCE_COMMIT__:string;
declare const __G3D_SOURCE_TREE__:string;
export const runtimeSha=async(b:ArrayBuffer)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",b)),v=>v.toString(16).padStart(2,"0")).join("");
export async function loadVerifiedRuntime(manifestUrl:string,runtime:"st"|"mt"){
 const response=await fetch(manifestUrl,{cache:"no-store"});
 if(!response.ok)throw Error("Current-source runtime unavailable; build the release candidate first.");
 const manifest=await response.json();
 if(manifest.schema!=="g3d-quadratic-runtime/1"||manifest.sourceCommit!==__G3D_SOURCE_COMMIT__||manifest.sourceTree!==__G3D_SOURCE_TREE__)throw Error("Runtime belongs to another source build; refresh or rebuild.");
 const v=manifest.variants?.[runtime] as RuntimeVariant;
 const pattern=new RegExp("^"+runtime+"-[a-f0-9]{16}/quadratic_kernel(?:_bg\\.wasm|\\.js)$");
 if(!v||!pattern.test(v.module)||!pattern.test(v.wasm)||! /^[a-f0-9]{64}$/.test(v.sha256)||v.bytes>16*1024*1024||v.bytes<1000||v.module.split("/")[0]!==v.wasm.split("/")[0]||!v.module.startsWith(runtime+"-"+v.sha256.slice(0,16)))throw Error("Invalid content-addressed WASM descriptor.");
 const url=new URL(v.module,manifestUrl),wasmUrl=new URL(v.wasm,manifestUrl);
 if(url.origin!==self.location.origin||wasmUrl.origin!==self.location.origin)throw Error("Cross-origin runtime is not permitted.");
 const wasm=await fetch(wasmUrl,{cache:"no-store"});if(!wasm.ok)throw Error("WASM asset missing.");const bytes=await wasm.arrayBuffer();
 const digest=await runtimeSha(bytes);if(bytes.byteLength!==v.bytes||digest!==v.sha256)throw Error("WASM asset hash mismatch.");
 const selectedFiles=Object.entries(manifest.files??{}).filter(([name])=>name.startsWith(runtime+"-"+v.sha256.slice(0,16)+"/"));
 if(!selectedFiles.some(([name])=>name===v.module))throw Error("Runtime glue inventory unavailable.");
 for(const [name,raw] of selectedFiles){
  if(name===v.wasm)continue;
  if(!/^[A-Za-z0-9_./-]+$/.test(name)||name.includes(".."))throw Error("Invalid runtime file path.");
  const expected=raw as {bytes:number;sha256:string},file=await fetch(new URL(name,manifestUrl),{cache:"no-store"});
  if(!file.ok)throw Error("Runtime file missing: "+name);
  const content=await file.arrayBuffer();if(content.byteLength!==expected.bytes||await runtimeSha(content)!==expected.sha256)throw Error("Runtime file hash mismatch: "+name);
 }
 const mod=await import(/* @vite-ignore */url.href);const initialized=await mod.default({module_or_path:bytes});
 const shared=typeof SharedArrayBuffer!=="undefined"&&initialized.memory?.buffer instanceof SharedArrayBuffer;
 if(shared!==(runtime==="mt"))throw Error("Loaded WASM memory does not match requested threading mode.");
 return {mod,initialized,digest,variant:v};
}
