import type {QuadraticSolvePort,QuadraticRuntimeResult} from "@g3d/core-contracts";
/** Separate short-lived worker. Hard termination is the cancellation contract;
 * no false cooperative cancellation while synchronous sparse solve is running. */
export const solveQuadraticBrowser:QuadraticSolvePort=(deck,mode,signal,stage)=>new Promise<QuadraticRuntimeResult>((resolve,reject)=>{
 if(signal.aborted){reject(new Error("Quadratic solve cancelled."));return;}
 const worker=new Worker(new URL("./quadraticBrowserWorker.ts",import.meta.url),{type:"module"});let done=false;
 const finish=(error?:Error,result?:QuadraticRuntimeResult)=>{if(done)return;done=true;signal.removeEventListener("abort",abort);worker.terminate();if(error)reject(error);else if(result)resolve(result);else reject(new Error("Missing quadratic result."));};
 const abort=()=>finish(new Error("Quadratic solve cancelled."));signal.addEventListener("abort",abort,{once:true});
 worker.onmessage=(e:MessageEvent<{stage?:string;error?:string;result?:QuadraticRuntimeResult}>)=>{if(e.data.stage)stage(e.data.stage);else if(e.data.error)finish(new Error(e.data.error));else finish(undefined,e.data.result);};
 worker.onerror=e=>finish(new Error(e.message||"Quadratic worker crashed or exceeded memory."));
 worker.onmessageerror=()=>finish(new Error("Quadratic result transfer failed."));
 worker.postMessage({deck,mode,manifestUrl:new URL("./quadratic-runtime/manifest.json",document.baseURI).href});
});
