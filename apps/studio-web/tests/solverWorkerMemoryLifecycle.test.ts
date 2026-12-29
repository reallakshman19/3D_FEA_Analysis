import {afterEach,describe,expect,it,vi} from "vitest";
import {FeaSolverClient} from "../../../packages/solver-fea/src/feaSolverClient";
import type {VolumeMeshPayload,Generic3dDocument,FeaStudySpec} from "@g3d/core-contracts";
class FakeWorker {
 static instances:FakeWorker[]=[];
 onmessage:((e:{data:unknown})=>void)|null=null;onerror:unknown;dead=false;
 requests:Array<{reqId:string}>=[];
 constructor(){FakeWorker.instances.push(this);}
 postMessage(r:{reqId:string}){this.requests.push(r);}
 terminate(){this.dead=true;}
 finish(i:number,ok=true){this.onmessage?.({data:{reqId:this.requests[i].reqId,kind:"response",ok,result:{token:i},...(ok?{}:{error:{code:"MEMORY_LIMIT",message:"test memory"}})}});}
}
const mesh=(n:number)=>({nodeCoordsF64:new Float64Array(n*3),elementConn:new Int32Array(),elementType:"tet4",boundaryTriIndices:new Uint32Array(),boundaryTriToElement:new Uint32Array(),elementQuality:new Float32Array(),physicalGroups:[],qualityStats:{elementCount:1,nodeCount:n},shellMeta:{isShellMesh:true}} as unknown as VolumeMeshPayload);
const doc={} as Generic3dDocument,study={} as FeaStudySpec;
afterEach(()=>{vi.unstubAllGlobals();FakeWorker.instances=[];});
describe("large solver worker lifecycle",()=>{
 it("retains pending work and releases high-water heap only when idle",async()=>{
  vi.stubGlobal("Worker",FakeWorker);const c=new FeaSolverClient();
  const a=c.solveGeneralShell(doc,study,mesh(20000)),b=c.init(),w=FakeWorker.instances[0];
  w.finish(0);await a;expect(w.dead).toBe(false);w.finish(1);await b;expect(w.dead).toBe(true);
  const next=c.init();expect(FakeWorker.instances).toHaveLength(2);FakeWorker.instances[1].finish(0);await next;await c.dispose();
 });
 it("normal small jobs retain the worker; an explicit memory refusal retires it",async()=>{
  vi.stubGlobal("Worker",FakeWorker);const c=new FeaSolverClient();
  const a=c.solveGeneralShell(doc,study,mesh(20)),w=FakeWorker.instances[0];w.finish(0);await a;expect(w.dead).toBe(false);
  const b=c.solveGeneralShell(doc,study,mesh(20));const rejected=expect(b).rejects.toThrow("MEMORY_LIMIT");w.finish(1,false);await rejected;expect(w.dead).toBe(true);
 });
});